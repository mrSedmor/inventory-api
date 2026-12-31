import { createHash, scrypt } from "node:crypto";
import request from "supertest";
import { expect, onTestFinished, test, vi } from "vitest";
import { createApp } from "../../app.ts";
import { openDatabase } from "../../db/database.ts";
import { sessions } from "../../db/schema.ts";
import { createLogger } from "../../logger.ts";
import { createUser } from "../users/users.ts";

// Keeps the real functions, but lets a test count the calls of `scrypt`.
vi.mock("node:crypto", { spy: true });

async function createTestApp() {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});
	const logLines: string[] = [];
	const logger = createLogger("trace", {
		write: (line) => logLines.push(line),
	});
	const app = createApp({ db, logger });
	const { temporaryPassword: password } = await createUser(db, {
		username: "anna",
		name: "Anna Smith",
		permissions: ["users:read", "users:create"],
	});

	function logIn(username = "anna", loginPassword = password) {
		return request(app)
			.post("/auth/login")
			.send({ username, password: loginPassword });
	}

	return { app, db, logIn, logLines, password };
}

/** Returns the value for the `Cookie` request header. */
function readSessionCookie(response: request.Response) {
	return response.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
}

const anna = {
	id: 1,
	username: "anna",
	name: "Anna Smith",
	active: true,
	permissions: ["users:create", "users:read"],
	mustChangePassword: true,
};

test("login returns the User and a Session cookie that gives access to GET /me", async () => {
	const { app, logIn } = await createTestApp();

	const login = await logIn();

	expect(login.status).toBe(200);
	expect(login.body).toEqual(anna);
	const me = await request(app)
		.get("/me")
		.set("Cookie", `theme=dark; ${readSessionCookie(login)}; lang=en`);
	expect(me.status).toBe(200);
	expect(me.body).toEqual(anna);
});

test("login accepts the username in any letter case", async () => {
	const { logIn } = await createTestApp();

	const response = await logIn("ANNA");

	expect(response.status).toBe(200);
	expect(response.body).toEqual(anna);
});

test("the Session cookie has the attributes that protect it", async () => {
	const { logIn } = await createTestApp();

	const response = await logIn();

	const cookies = response.get("Set-Cookie") ?? [];
	expect(cookies).toHaveLength(1);
	const [cookie = "", ...attributes] = (cookies[0] ?? "").split("; ");
	// 32 bytes take 43 characters in base64url.
	expect(cookie).toMatch(/^__Host-session=[\w-]{43}$/);
	expect(
		attributes.filter((attribute) => !attribute.startsWith("Expires=")).sort(),
	).toEqual([
		"HttpOnly",
		"Max-Age=86400",
		"Path=/",
		"SameSite=Strict",
		"Secure",
	]);
});

// The storage of the token is not visible in any response.
test("the database stores only the SHA-256 hash of the Session token", async () => {
	const { db, logIn } = await createTestApp();

	const token = readSessionCookie(await logIn()).split("=")[1] ?? "";

	const stored = db.select().from(sessions).all();
	expect(stored).toHaveLength(1);
	expect(stored[0]?.tokenHash).toBe(
		createHash("sha256").update(token).digest("hex"),
	);
	expect(JSON.stringify(stored)).not.toContain(token);
});

test("a User can have several Sessions at the same time", async () => {
	const { app, logIn } = await createTestApp();

	const computer = readSessionCookie(await logIn());
	const tablet = readSessionCookie(await logIn());

	expect(tablet).not.toBe(computer);
	for (const cookie of [computer, tablet]) {
		const response = await request(app).get("/me").set("Cookie", cookie);
		expect(response.status).toBe(200);
	}
});

test("an unknown username and a wrong password fail in the same way and take one password hash each", async () => {
	const { logIn } = await createTestApp();

	vi.mocked(scrypt).mockClear();
	const unknownUsername = await logIn("boris");
	const unknownUsernameHashes = vi
		.mocked(scrypt)
		.mock.calls.map(([, , keyLength, options]) => ({ keyLength, options }));
	vi.mocked(scrypt).mockClear();
	const wrongPassword = await logIn("anna", "wrong password");
	const wrongPasswordHashes = vi
		.mocked(scrypt)
		.mock.calls.map(([, , keyLength, options]) => ({ keyLength, options }));

	for (const response of [unknownUsername, wrongPassword]) {
		expect(response.status).toBe(401);
		expect(response.body).toEqual({
			error: {
				code: "INVALID_CREDENTIALS",
				message: "Wrong username or password",
			},
		});
		expect(response.get("Set-Cookie")).toBeUndefined();
	}
	expect(wrongPasswordHashes).toHaveLength(1);
	expect(unknownUsernameHashes).toEqual(wrongPasswordHashes);
});

test.each([
	["a missing password", "application/json", '{"username":"anna"}'],
	["a missing username", "application/json", '{"password":"my-secret"}'],
	[
		"a password that is not a string",
		"application/json",
		'{"username":"anna","password":123456789012}',
	],
	["an array", "application/json", "[]"],
	["an empty body", "application/json", ""],
	[
		"malformed JSON",
		"application/json",
		'{"username":"anna","password":"my-secret"',
	],
	[
		"a body that is too large",
		"application/json",
		`{"username":"anna","password":"${"a".repeat(200_000)}"}`,
	],
	[
		"a body that is not JSON",
		"application/x-www-form-urlencoded",
		"username=anna&password=my-secret",
	],
])("login rejects %s", async (_case, contentType, body) => {
	const { app, logLines } = await createTestApp();

	const response = await request(app)
		.post("/auth/login")
		.set("Content-Type", contentType)
		.send(body);

	expect(response.status).toBe(400);
	expect(response.body).toEqual({
		error: { code: "VALIDATION_ERROR", message: expect.any(String) },
	});
	expect(response.text).not.toContain("my-secret");
	expect(logLines.join()).not.toContain("my-secret");
});

test("successful and failed logins are logged without passwords or tokens", async () => {
	const { logIn, logLines, password } = await createTestApp();
	function readLoginEntries() {
		return logLines
			.splice(0)
			.map((line) => JSON.parse(line))
			.filter(({ action }) => action !== undefined);
	}

	const login = await logIn("Anna");
	const log = logLines.join();
	expect(readLoginEntries()).toMatchObject([
		{
			level: 30,
			actor: { id: 1, username: "anna" },
			action: "auth.login",
			outcome: "success",
		},
	]);
	expect(log).toContain("set-cookie");
	expect(log).not.toContain(password);
	expect(log).not.toContain(readSessionCookie(login).split("=")[1]);

	await logIn("anna", "wrong-password");
	// People sometimes type their password in the username field.
	await logIn("typed-password", "wrong-password");
	const failureLog = logLines.join();
	expect(readLoginEntries()).toMatchObject([
		{
			level: 40,
			action: "auth.login",
			outcome: "failure",
			reason: "wrong password",
			target: { id: 1, username: "anna" },
		},
		{
			level: 40,
			action: "auth.login",
			outcome: "failure",
			reason: "unknown username",
		},
	]);
	expect(failureLog).not.toContain("wrong-password");
	expect(failureLog).not.toContain("typed-password");
});
