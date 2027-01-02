import request from "supertest";
import { expect, onTestFinished, test } from "vitest";
import { createCheckedApp } from "../../checked-app.ts";
import { openDatabase } from "../../db/database.ts";
import { createLogger } from "../../logger.ts";
import { createUser } from "./users.ts";

const NEW_PASSWORD = "correct horse battery";

async function createTestApp() {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});
	const logLines: string[] = [];
	const logger = createLogger("trace", {
		write: (line) => logLines.push(line),
	});
	const app = createCheckedApp({ db, logger });
	const { temporaryPassword } = await createUser(db, {
		username: "anna",
		name: "Anna Smith",
		permissions: [],
	});

	function logIn(password: string, username = "anna") {
		return request(app).post("/auth/login").send({ username, password });
	}

	/** Logs in and returns the value for the `Cookie` request header. */
	async function startSession(password: string, username = "anna") {
		const login = await logIn(password, username);
		expect(login.status).toBe(200);
		return login.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
	}

	function getMe(cookie: string) {
		return request(app).get("/me").set("Cookie", cookie);
	}

	function changePassword(cookie: string, body: object) {
		return request(app).put("/me/password").set("Cookie", cookie).send(body);
	}

	return {
		app,
		changePassword,
		db,
		getMe,
		logIn,
		logLines,
		startSession,
		temporaryPassword,
	};
}

test("a User replaces a Temporary Password, and then only the new password works", async () => {
	const { changePassword, getMe, logIn, startSession, temporaryPassword } =
		await createTestApp();
	const cookie = await startSession(temporaryPassword);
	expect((await getMe(cookie)).body.mustChangePassword).toBe(true);

	const change = await changePassword(cookie, {
		currentPassword: temporaryPassword,
		newPassword: NEW_PASSWORD,
	});

	expect(change.status).toBe(204);
	expect((await getMe(cookie)).body.mustChangePassword).toBe(false);
	expect((await logIn(temporaryPassword)).status).toBe(401);
	const login = await logIn(NEW_PASSWORD);
	expect(login.status).toBe(200);
	expect(login.body.mustChangePassword).toBe(false);
});

test("a User can change their own password again later", async () => {
	const { changePassword, logIn, startSession, temporaryPassword } =
		await createTestApp();
	const cookie = await startSession(temporaryPassword);
	await changePassword(cookie, {
		currentPassword: temporaryPassword,
		newPassword: NEW_PASSWORD,
	});

	const change = await changePassword(cookie, {
		currentPassword: NEW_PASSWORD,
		newPassword: "another long password",
	});

	expect(change.status).toBe(204);
	expect((await logIn(NEW_PASSWORD)).status).toBe(401);
	expect((await logIn("another long password")).status).toBe(200);
});

test("a password change ends the User's other Sessions and keeps the current one", async () => {
	const { changePassword, db, getMe, startSession, temporaryPassword } =
		await createTestApp();
	const boris = await createUser(db, {
		username: "boris",
		name: "Boris Brown",
		permissions: [],
	});
	const computer = await startSession(temporaryPassword);
	const tablet = await startSession(temporaryPassword);
	const otherUser = await startSession(boris.temporaryPassword, "boris");

	await changePassword(computer, {
		currentPassword: temporaryPassword,
		newPassword: NEW_PASSWORD,
	});

	expect((await getMe(computer)).status).toBe(200);
	expect((await getMe(tablet)).status).toBe(401);
	expect((await getMe(otherUser)).status).toBe(200);
});

test("a wrong current password changes nothing", async () => {
	const { changePassword, getMe, logIn, startSession, temporaryPassword } =
		await createTestApp();
	const computer = await startSession(temporaryPassword);
	const tablet = await startSession(temporaryPassword);

	const change = await changePassword(computer, {
		currentPassword: "wrong password",
		newPassword: NEW_PASSWORD,
	});

	expect(change.status).toBe(400);
	expect(change.body).toEqual({
		error: {
			code: "INVALID_CURRENT_PASSWORD",
			message: "Wrong current password",
		},
	});
	expect((await getMe(tablet)).status).toBe(200);
	expect((await logIn(NEW_PASSWORD)).status).toBe(401);
	expect((await logIn(temporaryPassword)).status).toBe(200);
});

test("only one of two simultaneous changes with the same current password succeeds", async () => {
	const { changePassword, startSession, temporaryPassword } =
		await createTestApp();
	const cookie = await startSession(temporaryPassword);

	const changes = await Promise.all(
		["first new password", "second new password"].map((newPassword) =>
			changePassword(cookie, {
				currentPassword: temporaryPassword,
				newPassword,
			}),
		),
	);

	expect(changes.map(({ status }) => status).sort()).toEqual([204, 400]);
});

test.each([
	["12 characters", "a".repeat(12)],
	["128 characters", "a".repeat(128)],
	["128 characters outside the basic plane", "🔑".repeat(128)],
	["spaces at both ends", "  long password  "],
])(
	"a new password with %s is accepted unchanged",
	async (_case, newPassword) => {
		const { changePassword, logIn, startSession, temporaryPassword } =
			await createTestApp();
		const cookie = await startSession(temporaryPassword);

		const change = await changePassword(cookie, {
			currentPassword: temporaryPassword,
			newPassword,
		});

		expect(change.status).toBe(204);
		expect((await logIn(newPassword)).status).toBe(200);
		if (newPassword !== newPassword.trim()) {
			expect((await logIn(newPassword.trim())).status).toBe(401);
		}
	},
);

test.each([
	["11 characters", { newPassword: "a".repeat(11) }],
	["11 characters outside the basic plane", { newPassword: "🔑".repeat(11) }],
	["129 characters", { newPassword: "a".repeat(129) }],
	["a type other than string", { newPassword: 123456789012 }],
	["no value", {}],
])("a new password with %s is rejected", async (_case, body) => {
	const { changePassword, logIn, startSession, temporaryPassword } =
		await createTestApp();
	const cookie = await startSession(temporaryPassword);

	const change = await changePassword(cookie, {
		currentPassword: temporaryPassword,
		...body,
	});

	expect(change.status).toBe(400);
	expect(change.body).toEqual({
		error: { code: "VALIDATION_ERROR", message: expect.any(String) },
	});
	expect((await logIn(temporaryPassword)).status).toBe(200);
});

test("a new password that equals the current one is rejected", async () => {
	const { changePassword, getMe, startSession, temporaryPassword } =
		await createTestApp();
	const cookie = await startSession(temporaryPassword);

	const change = await changePassword(cookie, {
		currentPassword: temporaryPassword,
		newPassword: temporaryPassword,
	});

	expect(change.status).toBe(400);
	expect(change.body.error.code).toBe("VALIDATION_ERROR");
	expect((await getMe(cookie)).body.mustChangePassword).toBe(true);
});

test("a password change without the current password is rejected", async () => {
	const { changePassword, startSession, temporaryPassword } =
		await createTestApp();
	const cookie = await startSession(temporaryPassword);

	const change = await changePassword(cookie, { newPassword: NEW_PASSWORD });

	expect(change.status).toBe(400);
	expect(change.body.error.code).toBe("VALIDATION_ERROR");
});

test("a password change without a Session is rejected", async () => {
	const { changePassword, temporaryPassword } = await createTestApp();

	const change = await changePassword("", {
		currentPassword: temporaryPassword,
		newPassword: NEW_PASSWORD,
	});

	expect(change.status).toBe(401);
});

test("a password change is logged without passwords", async () => {
	const { changePassword, logLines, startSession, temporaryPassword } =
		await createTestApp();
	const cookie = await startSession(temporaryPassword);
	logLines.length = 0;

	await changePassword(cookie, {
		currentPassword: temporaryPassword,
		newPassword: NEW_PASSWORD,
	});

	const entries = logLines
		.map((line) => JSON.parse(line))
		.filter(({ action }) => action !== undefined);
	expect(entries).toMatchObject([
		{
			level: 30,
			actor: { id: 1, username: "anna" },
			action: "user.change-password",
			target: { id: 1, username: "anna" },
		},
	]);
	expect(logLines.join()).not.toContain(temporaryPassword);
	expect(logLines.join()).not.toContain(NEW_PASSWORD);
});
