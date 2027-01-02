import { scryptSync } from "node:crypto";
import request from "supertest";
import { expect, onTestFinished, test, vi } from "vitest";
import { createCheckedApp } from "./checked-app.ts";
import { runCli } from "./cli.ts";
import { openDatabase } from "./db/database.ts";
import { userPermissions, users } from "./db/schema.ts";
import { createLogger } from "./logger.ts";

function createTestCli() {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});
	const logLines: string[] = [];
	const logger = createLogger("trace", {
		write: (line) => logLines.push(line),
	});

	async function run(...args: string[]) {
		let output = "";
		const exitCode = await runCli(args, {
			db,
			logger,
			output: {
				write: (text) => {
					output += text;
				},
			},
		});
		return { exitCode, output };
	}

	return { db, logger, logLines, run };
}

function readTemporaryPassword(output: string) {
	return /^Temporary Password: (.+)$/m.exec(output)?.[1] ?? "";
}

test("a User from create-user can log in with the printed Temporary Password", async () => {
	const { db, logger, run } = createTestCli();

	const { output } = await run("create-user", "Anna", "Anna Smith", "*");

	const login = await request(createCheckedApp({ db, logger }))
		.post("/auth/login")
		.send({ username: "anna", password: readTemporaryPassword(output) });
	expect(login.status).toBe(200);
	expect(login.body).toMatchObject({ username: "anna", permissions: ["*"] });
});

// The expiry is not visible in any response, so the stored User is read from the database.
test("create-user stores the User with a Temporary Password that expires in 24 hours", async () => {
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-01T10:00:00Z") });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const { db, run } = createTestCli();

	const { exitCode, output } = await run("create-user", "anna", "Anna Smith");

	expect(exitCode).toBe(0);
	const password = readTemporaryPassword(output);
	expect(password.length).toBeGreaterThanOrEqual(12);
	expect(password.length).toBeLessThanOrEqual(128);
	expect(output.split(password)).toHaveLength(2);
	expect(db.select().from(users).all()).toEqual([
		{
			id: 1,
			username: "anna",
			name: "Anna Smith",
			passwordHash: expect.any(String),
			temporaryPasswordExpiresAt: new Date("2026-03-02T10:00:00Z"),
			active: true,
			createdAt: new Date("2026-03-01T10:00:00Z"),
		},
	]);
	expect(db.select().from(userPermissions).all()).toEqual([]);
});

test("the password is stored only as a salted scrypt hash with its parameters", async () => {
	const { db, run } = createTestCli();

	const first = await run("create-user", "anna", "Anna Smith");
	const second = await run("create-user", "boris", "Boris Brown");

	const [anna, boris] = db.select().from(users).all();
	for (const [user, { output }] of [
		[anna, first],
		[boris, second],
	] as const) {
		const [, id, parameters = "", salt = "", key] =
			user?.passwordHash.split("$") ?? [];
		const [, ln, r, p] = /^ln=(\d+),r=(\d+),p=(\d+)$/.exec(parameters) ?? [];
		const expectedKey = scryptSync(
			readTemporaryPassword(output),
			Buffer.from(salt, "base64"),
			32,
			{
				N: 2 ** Number(ln),
				r: Number(r),
				p: Number(p),
				maxmem: 256 * 1024 * 1024,
			},
		);
		expect(id).toBe("scrypt");
		expect(key).toBe(expectedKey.toString("base64"));
	}
	expect(anna?.passwordHash.split("$")[3]).not.toBe(
		boris?.passwordHash.split("$")[3],
	);
});

test("create-user stores wildcard and known Permissions, each once", async () => {
	const { db, run } = createTestCli();

	const { exitCode } = await run(
		"create-user",
		"anna",
		"Anna Smith",
		"*",
		"users:*",
		"users:read",
		"users:read",
	);

	expect(exitCode).toBe(0);
	const stored = db.select().from(userPermissions).all();
	expect(stored).toHaveLength(3);
	expect(stored).toEqual(
		expect.arrayContaining([
			{ userId: 1, permission: "*" },
			{ userId: 1, permission: "users:*" },
			{ userId: 1, permission: "users:read" },
		]),
	);
});

test("the username is stored in lower case and is unique in any letter case", async () => {
	const { db, run } = createTestCli();

	const first = await run("create-user", "Anna.S_1-x", "Anna Smith");
	const second = await run("create-user", "ANNA.s_1-X", "Another Anna", "*");

	expect(first.exitCode).toBe(0);
	expect(second.exitCode).not.toBe(0);
	expect(second.output).toContain('Username "anna.s_1-x" is already taken');
	expect(db.select().from(users).all()).toMatchObject([
		{ username: "anna.s_1-x", name: "Anna Smith" },
	]);
	expect(db.select().from(userPermissions).all()).toEqual([]);
});

test.each(["abc", "a".repeat(32)])(
	"accepts the username %j",
	async (username) => {
		const { run } = createTestCli();

		expect((await run("create-user", username, "Anna")).exitCode).toBe(0);
	},
);

test.each([
	["a short username", ["create-user", "ab", "Anna"], "Username"],
	["a long username", ["create-user", "a".repeat(33), "Anna"], "Username"],
	["a space in the username", ["create-user", "an na", "Anna"], "Username"],
	["a non-Latin username", ["create-user", "анна", "Anna"], "Username"],
	["an empty name", ["create-user", "anna", " "], "Name"],
	[
		"an unknown Permission",
		["create-user", "anna", "Anna", "users:read", "itmes:read"],
		'Unknown Permission "itmes:read"',
	],
	[
		"a wildcard over an unknown resource",
		["create-user", "anna", "Anna", "itmes:*"],
		'Unknown Permission "itmes:*"',
	],
	[
		"another wildcard form",
		["create-user", "anna", "Anna", "*:read"],
		'Unknown Permission "*:read"',
	],
	["a missing name", ["create-user", "anna"], "Usage"],
	["a missing command", [], "Usage"],
	["an unknown command", ["delete-user", "anna", "Anna"], "Usage"],
	[
		"an option for the password",
		["create-user", "anna", "Anna", "--password=my-secret-password"],
		"--password",
	],
])(
	"rejects %s with a message and stores nothing",
	async (_case, args, message) => {
		const { db, logLines, run } = createTestCli();

		const { exitCode, output } = await run(...args);

		expect(exitCode).not.toBe(0);
		expect(output).toContain(message);
		expect(output).not.toContain("Temporary Password:");
		expect(db.select().from(users).all()).toEqual([]);
		expect(db.select().from(userPermissions).all()).toEqual([]);
		expect(logLines).toEqual([]);
	},
);

test("creating a User is logged with actor, action and target, without the password", async () => {
	const { logLines, run } = createTestCli();

	const { output } = await run("create-user", "Anna", "Anna Smith", "*");

	expect(logLines).toHaveLength(1);
	const [line = ""] = logLines;
	expect(JSON.parse(line)).toMatchObject({
		level: 30,
		actor: "cli",
		action: "user.create",
		target: { id: 1, username: "anna" },
	});
	expect(line).not.toContain(readTemporaryPassword(output));
	expect(line).not.toContain("scrypt");
});

test("reset-password replaces the password of the only Administrator, in any letter case", async () => {
	const { db, logger, logLines, run } = createTestCli();
	const app = createCheckedApp({ db, logger });
	const created = await run("create-user", "anna", "Anna Smith", "*");
	const oldPassword = readTemporaryPassword(created.output);
	const oldLogin = await request(app)
		.post("/auth/login")
		.send({ username: "anna", password: oldPassword });
	const oldCookie = oldLogin.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
	logLines.length = 0;

	const { exitCode, output } = await run("reset-password", "ANNA");

	expect(exitCode).toBe(0);
	const password = readTemporaryPassword(output);
	expect(output.split(password)).toHaveLength(2);
	expect(logLines).toHaveLength(1);
	const [line = ""] = logLines;
	expect(JSON.parse(line)).toMatchObject({
		level: 30,
		actor: "cli",
		action: "user.reset-password",
		target: { id: 1, username: "anna" },
	});
	expect(line).not.toContain(password);
	expect(line).not.toContain("scrypt");
	const oldSession = await request(app).get("/me").set("Cookie", oldCookie);
	expect(oldSession.status).toBe(401);
	const oldAttempt = await request(app)
		.post("/auth/login")
		.send({ username: "anna", password: oldPassword });
	expect(oldAttempt.status).toBe(401);
	const login = await request(app)
		.post("/auth/login")
		.send({ username: "anna", password });
	expect(login.status).toBe(200);
	expect(login.body).toMatchObject({
		permissions: ["*"],
		mustChangePassword: true,
	});
});

test.each([
	["an unknown User", ["reset-password", "boris"], 'User "boris" not found'],
	["a missing username", ["reset-password"], "Usage"],
	["an extra argument", ["reset-password", "anna", "my-password"], "Usage"],
])(
	"reset-password rejects %s with a message and changes nothing",
	async (_case, args, message) => {
		const { db, logLines, run } = createTestCli();
		await run("create-user", "anna", "Anna Smith", "*");
		const before = db.select().from(users).all();
		logLines.length = 0;

		const { exitCode, output } = await run(...args);

		expect(exitCode).not.toBe(0);
		expect(output).toContain(message);
		expect(output).not.toContain("Temporary Password:");
		expect(db.select().from(users).all()).toEqual(before);
		expect(logLines).toEqual([]);
	},
);
