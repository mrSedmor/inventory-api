import { scrypt } from "node:crypto";
import { eq, ne } from "drizzle-orm";
import request from "supertest";
import { expect, onTestFinished, test, vi } from "vitest";
import { createCheckedApp } from "../../checked-app.ts";
import { type Database, openDatabase } from "../../db/database.ts";
import { sessions, userPermissions, users } from "../../db/schema.ts";
import { createLogger } from "../../logger.ts";
import { createSession } from "../auth/sessions.ts";
import { createUser } from "./users.ts";

// Keeps the real functions, but lets a test hold back a call of `scrypt`.
vi.mock("node:crypto", { spy: true });

const PASSWORD = "correct horse battery";

/** Builds an app with the User `anna`, who has replaced the Temporary Password and is logged in. */
async function createTestApp(permissions: string[]) {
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
		permissions,
	});

	function logIn(username: string, password: string) {
		return request(app).post("/auth/login").send({ username, password });
	}

	/** Logs in, replaces the Temporary Password and returns the value for the `Cookie` header. */
	async function startSession(username: string, currentPassword: string) {
		const login = await logIn(username, currentPassword);
		const cookie = login.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
		const change = await request(app)
			.put("/me/password")
			.set("Cookie", cookie)
			.send({ currentPassword, newPassword: PASSWORD });
		expect(change.status).toBe(204);
		return cookie;
	}

	const cookie = await startSession("anna", temporaryPassword);

	function listUsers(sessionCookie = cookie) {
		return request(app).get("/users").set("Cookie", sessionCookie);
	}

	function postUser(body: object) {
		return request(app).post("/users").set("Cookie", cookie).send(body);
	}

	function putPermissions(
		id: number | string,
		permissions: unknown,
		sessionCookie = cookie,
	) {
		return request(app)
			.put(`/users/${id}/permissions`)
			.set("Cookie", sessionCookie)
			.send({ permissions });
	}

	function setActive(
		id: number | string,
		action: "deactivate" | "activate",
		sessionCookie = cookie,
	) {
		return request(app)
			.post(`/users/${id}/${action}`)
			.set("Cookie", sessionCookie);
	}

	function resetPassword(id: number | string, sessionCookie = cookie) {
		return request(app)
			.post(`/users/${id}/reset-password`)
			.set("Cookie", sessionCookie);
	}

	return {
		app,
		cookie,
		db,
		listUsers,
		logIn,
		logLines,
		postUser,
		putPermissions,
		resetPassword,
		setActive,
		startSession,
	};
}

const forbidden = {
	error: { code: "FORBIDDEN", message: "Permission denied" },
};
const unauthenticated = {
	error: { code: "UNAUTHENTICATED", message: "Authentication required" },
};

test("GET /users returns all Users with their Permissions and state", async () => {
	const { db, listUsers } = await createTestApp(["users:read", "users:create"]);
	await createUser(db, {
		username: "boris",
		name: "Boris Brown",
		permissions: [],
	});

	const response = await listUsers();

	expect(response.status).toBe(200);
	expect(response.body).toEqual([
		{
			id: 1,
			username: "anna",
			name: "Anna Smith",
			active: true,
			permissions: ["users:create", "users:read"],
			mustChangePassword: false,
		},
		{
			id: 2,
			username: "boris",
			name: "Boris Brown",
			active: true,
			permissions: [],
			mustChangePassword: true,
		},
	]);
});

test.each([["users:read"], ["users:*"], ["*"]])(
	"the Permission %s gives access to GET /users",
	async (permission) => {
		const { listUsers } = await createTestApp([permission]);

		expect((await listUsers()).status).toBe(200);
	},
);

test.each([
	["no Permissions", []],
	["only another Permission", ["users:create"]],
])("a User with %s cannot list Users", async (_case, permissions) => {
	const { listUsers } = await createTestApp(permissions);

	const response = await listUsers();

	expect(response.status).toBe(403);
	expect(response.body).toEqual(forbidden);
});

const boris = { username: "boris", name: "Boris Brown", permissions: [] };

test("POST /users returns the new User and a Temporary Password", async () => {
	const { listUsers, postUser } = await createTestApp(["*"]);

	const response = await postUser({
		username: "Boris",
		name: " Boris Brown ",
		permissions: ["users:read", "users:create", "users:read"],
	});

	expect(response.status).toBe(201);
	expect(response.body).toEqual({
		user: {
			id: 2,
			username: "boris",
			name: "Boris Brown",
			active: true,
			permissions: ["users:create", "users:read"],
			mustChangePassword: true,
		},
		temporaryPassword: expect.any(String),
	});
	expect((await listUsers()).body[1]).toEqual(response.body.user);
});

test("a new User logs in with the Temporary Password and must replace it", async () => {
	const { listUsers, logIn, postUser, startSession } = await createTestApp([
		"*",
	]);
	const { temporaryPassword } = (
		await postUser({ ...boris, permissions: ["users:read"] })
	).body;

	const login = await logIn("boris", temporaryPassword);
	expect(login.status).toBe(200);
	const denied = await listUsers(login.get("Set-Cookie")?.[0]?.split(";")[0]);
	expect(denied.status).toBe(403);
	expect(denied.body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");

	const cookie = await startSession("boris", temporaryPassword);
	expect((await listUsers(cookie)).status).toBe(200);
});

test("a User without users:create cannot create Users", async () => {
	const { listUsers, postUser } = await createTestApp(["users:read"]);

	const response = await postUser(boris);

	expect(response.status).toBe(403);
	expect(response.body).toEqual(forbidden);
	expect((await listUsers()).body).toHaveLength(1);
});

const ALL_USERS_PERMISSIONS = [
	"users:read",
	"users:create",
	"users:update-permissions",
	"users:set-active",
	"users:reset-password",
];

test.each([
	[["users:create"], []],
	[["users:create"], ["users:create"]],
	[["users:*"], ALL_USERS_PERMISSIONS],
	[["users:*"], ["users:*"]],
	[["*"], ["*", "users:*", "users:read"]],
])("a User with %j can grant %j", async (held, permissions) => {
	const { postUser } = await createTestApp(held);

	const response = await postUser({ ...boris, permissions });

	expect(response.status).toBe(201);
	expect(response.body.user.permissions).toEqual([...permissions].sort());
});

test.each([
	[["users:create", "users:read"], ["users:set-active"]],
	[
		["users:create", "users:read"],
		["users:read", "users:set-active"],
	],
	[ALL_USERS_PERMISSIONS, ["users:*"]],
	[["users:*"], ["*"]],
])(
	"a User with %j cannot grant %j, and nothing is stored",
	async (held, permissions) => {
		const { listUsers, postUser } = await createTestApp(held);

		const response = await postUser({ ...boris, permissions });

		expect(response.status).toBe(403);
		expect(response.body).toEqual({
			error: {
				code: "FORBIDDEN",
				message: "You can grant only Permissions that you hold",
			},
		});
		expect((await listUsers()).body).toHaveLength(1);
	},
);

// Changed in the database, because the mock of `scrypt` cannot wait for a request.
test("a Permission that the actor loses while the request runs is not granted", async () => {
	const { db, postUser } = await createTestApp(["*"]);
	const { scrypt: originalScrypt } =
		await vi.importActual<typeof import("node:crypto")>("node:crypto");
	vi.mocked(scrypt).mockImplementationOnce((...args) => {
		db.delete(userPermissions).run();
		originalScrypt(...args);
	});

	const response = await postUser({ ...boris, permissions: ["*"] });

	expect(response.status).toBe(403);
	expect(db.select().from(userPermissions).all()).toEqual([]);
});

test.each([
	["an unknown Permission", { permissions: ["itmes:read"] }],
	["an unknown wildcard", { permissions: ["*:read"] }],
	["no list of Permissions", { permissions: undefined }],
	["an invalid username", { username: "b" }],
	["an empty name", { name: " " }],
])("POST /users with %s is rejected", async (_case, change) => {
	const { listUsers, postUser } = await createTestApp(["*"]);

	const response = await postUser({ ...boris, ...change });

	expect(response.status).toBe(400);
	expect(response.body).toEqual({
		error: { code: "VALIDATION_ERROR", message: expect.any(String) },
	});
	expect((await listUsers()).body).toHaveLength(1);
});

test("a username that is taken in another letter case is rejected", async () => {
	const { listUsers, postUser } = await createTestApp(["*"]);

	const response = await postUser({ ...boris, username: "ANNA" });

	expect(response.status).toBe(409);
	expect(response.body).toEqual({
		error: {
			code: "USERNAME_TAKEN",
			message: 'Username "anna" is already taken',
		},
	});
	expect((await listUsers()).body).toHaveLength(1);
});

test("creating a User is logged with actor, action and target, without the password", async () => {
	const { logLines, postUser } = await createTestApp(["*"]);
	logLines.length = 0;

	const { temporaryPassword } = (await postUser(boris)).body;

	const entries = logLines
		.map((line) => JSON.parse(line))
		.filter(({ action }) => action !== undefined);
	expect(entries).toHaveLength(1);
	expect(entries[0]).toMatchObject({
		level: 30,
		actor: { id: 1, username: "anna" },
		action: "user.create",
	});
	expect(entries[0].target).toEqual({ id: 2, username: "boris" });
	expect(logLines.join()).not.toContain(temporaryPassword);
	expect(logLines.join()).not.toContain("scrypt");
});

test("PUT /users/:id/permissions replaces the whole set and returns the User", async () => {
	const { db, listUsers, putPermissions } = await createTestApp(["*"]);
	await createUser(db, { ...boris, permissions: ["users:read"] });

	const response = await putPermissions(2, [
		"users:set-active",
		"users:create",
		"users:create",
	]);

	expect(response.status).toBe(200);
	expect(response.body).toEqual({
		id: 2,
		username: "boris",
		name: "Boris Brown",
		active: true,
		permissions: ["users:create", "users:set-active"],
		mustChangePassword: true,
	});
	expect((await listUsers()).body[1]).toEqual(response.body);
});

test("a User without users:update-permissions cannot change Permissions", async () => {
	const { db, listUsers, putPermissions } = await createTestApp(["users:read"]);
	await createUser(db, boris);

	const response = await putPermissions(2, ["users:read"]);

	expect(response.status).toBe(403);
	expect(response.body).toEqual(forbidden);
	expect((await listUsers()).body[1].permissions).toEqual([]);
});

test.each([
	[
		["users:read", "users:update-permissions"],
		["users:read"],
		["users:read", "users:set-active"],
		"You can grant only Permissions that you hold",
	],
	[["users:*"], [], ["*"], "You can grant only Permissions that you hold"],
	[
		["users:read", "users:update-permissions"],
		["users:set-active"],
		["users:read"],
		"This User has Permissions that you do not hold",
	],
	[
		ALL_USERS_PERMISSIONS,
		["users:*"],
		[],
		"This User has Permissions that you do not hold",
	],
])(
	"a User with %j cannot change %j to %j, and nothing is stored",
	async (held, from, to, message) => {
		const { db, listUsers, putPermissions } = await createTestApp(held);
		await createUser(db, { ...boris, permissions: from });

		const response = await putPermissions(2, to);

		expect(response.status).toBe(403);
		expect(response.body).toEqual({ error: { code: "FORBIDDEN", message } });
		expect((await listUsers()).body[1].permissions).toEqual(from);
	},
);

test("Users can reduce their own Permissions but cannot add any", async () => {
	const { listUsers, putPermissions } = await createTestApp([
		"users:read",
		"users:create",
		"users:update-permissions",
	]);

	const reduced = await putPermissions(1, [
		"users:read",
		"users:update-permissions",
	]);
	expect(reduced.status).toBe(200);
	expect(reduced.body.permissions).toEqual([
		"users:read",
		"users:update-permissions",
	]);

	const restored = await putPermissions(1, [
		"users:read",
		"users:create",
		"users:update-permissions",
	]);
	expect(restored.status).toBe(403);
	expect((await listUsers()).body[0]).toEqual(reduced.body);
});

test.each([["999"], ["0"], ["-1"], ["1.0"], ["0x1"], ["anna"]])(
	"changing the Permissions of the unknown User %s returns 404",
	async (id) => {
		const { listUsers, putPermissions } = await createTestApp(["*"]);

		const response = await putPermissions(id, ["*", "users:read"]);

		expect(response.status).toBe(404);
		expect(response.body).toEqual({
			error: { code: "NOT_FOUND", message: "User not found" },
		});
		expect((await listUsers()).body[0].permissions).toEqual(["*"]);
	},
);

test.each([
	["an unknown Permission", ["users:read", "itmes:read"]],
	["an unknown wildcard", ["*:read"]],
	["no list of Permissions", undefined],
])(
	"a change of Permissions with %s is rejected",
	async (_case, permissions) => {
		const { db, listUsers, putPermissions } = await createTestApp(["*"]);
		await createUser(db, { ...boris, permissions: ["users:read"] });

		const response = await putPermissions(2, permissions);

		expect(response.status).toBe(400);
		expect(response.body).toEqual({
			error: { code: "VALIDATION_ERROR", message: expect.any(String) },
		});
		expect((await listUsers()).body[1].permissions).toEqual(["users:read"]);
	},
);

test.each([
	["post", "/users"],
	["put", "/users/1/permissions"],
] as const)(
	"without the Permission for %s %s, malformed JSON returns 400 and an invalid body returns 403",
	async (method, path) => {
		const { app, cookie } = await createTestApp(["users:read"]);
		function send(body: string) {
			return request(app)
				[method](path)
				.set("Cookie", cookie)
				.set("Content-Type", "application/json")
				.send(body);
		}

		const malformed = await send('{"permissions":');
		const invalid = await send("{}");

		expect(malformed.status).toBe(400);
		expect(malformed.body).toEqual({
			error: {
				code: "VALIDATION_ERROR",
				message: "Invalid request body or URL",
			},
		});
		expect(invalid.status).toBe(403);
		expect(invalid.body).toEqual(forbidden);
	},
);

test("a change of Permissions applies from the target's next request", async () => {
	const { db, listUsers, putPermissions, startSession } = await createTestApp([
		"*",
	]);
	const { temporaryPassword } = await createUser(db, boris);
	const cookie = await startSession("boris", temporaryPassword);
	expect((await listUsers(cookie)).status).toBe(403);

	await putPermissions(2, ["users:read"]);
	expect((await listUsers(cookie)).status).toBe(200);

	await putPermissions(2, []);
	expect((await listUsers(cookie)).status).toBe(403);
});

test("two Administrators can change each other's Permissions", async () => {
	const { db, putPermissions, startSession } = await createTestApp(["*"]);
	const { temporaryPassword } = await createUser(db, {
		...boris,
		permissions: ["*"],
	});
	const cookie = await startSession("boris", temporaryPassword);

	const byAnna = await putPermissions(2, ["*", "users:read"]);
	expect(byAnna.status).toBe(200);
	expect(byAnna.body.permissions).toEqual(["*", "users:read"]);

	const byBoris = await putPermissions(1, ["users:read"], cookie);
	expect(byBoris.status).toBe(200);
	expect(byBoris.body.permissions).toEqual(["users:read"]);
});

const lastAdministrator = {
	error: {
		code: "LAST_ADMINISTRATOR",
		message: "The last active Administrator must keep the Permission *",
	},
};

test.each([[[]], [["users:*"]]])(
	"the last Administrator cannot change their own Permissions to %j",
	async (permissions) => {
		const { db, listUsers, putPermissions } = await createTestApp(["*"]);
		await createUser(db, { ...boris, permissions: ["users:*"] });

		const response = await putPermissions(1, permissions);

		expect(response.status).toBe(409);
		expect(response.body).toEqual(lastAdministrator);
		expect((await listUsers()).body[0].permissions).toEqual(["*"]);
	},
);

test("the last Administrator can change their other Permissions", async () => {
	const { putPermissions } = await createTestApp(["*", "users:read"]);

	const response = await putPermissions(1, ["*"]);

	expect(response.status).toBe(200);
	expect(response.body.permissions).toEqual(["*"]);
});

test("a Deactivated User does not count as the last active Administrator", async () => {
	const { db, putPermissions, setActive } = await createTestApp(["*"]);
	await createUser(db, { ...boris, permissions: ["*"] });
	expect((await setActive(2, "deactivate")).status).toBe(200);

	const ownChange = await putPermissions(1, []);
	expect(ownChange.status).toBe(409);
	expect(ownChange.body).toEqual(lastAdministrator);

	expect((await putPermissions(2, [])).status).toBe(200);
});

test("a change of Permissions is logged with actor, action and target", async () => {
	const { db, logLines, putPermissions } = await createTestApp(["*"]);
	await createUser(db, boris);
	logLines.length = 0;

	await putPermissions(2, ["users:read"]);

	const entries = logLines
		.map((line) => JSON.parse(line))
		.filter(({ action }) => action !== undefined);
	expect(entries).toHaveLength(1);
	expect(entries[0]).toMatchObject({
		level: 30,
		actor: { id: 1, username: "anna" },
		action: "user.update-permissions",
	});
	expect(entries[0].target).toEqual({ id: 2, username: "boris" });
});

test("a Permission that the actor loses before the body is read is not granted", async () => {
	const { db, putPermissions } = await createTestApp(["*"]);
	await createUser(db, boris);
	const originalParse = JSON.parse;
	const parse = vi.spyOn(JSON, "parse");
	onTestFinished(() => parse.mockRestore());
	// The body is parsed after the authentication, which has read the old Permissions.
	parse.mockImplementationOnce((...args) => {
		db.delete(userPermissions).run();
		return originalParse(...args);
	});

	const response = await putPermissions(2, ["users:read"]);

	expect(response.status).toBe(403);
	expect(db.select().from(userPermissions).all()).toEqual([]);
});

test("deactivation returns the User and ends all their Sessions", async () => {
	const { db, listUsers, logIn, setActive, startSession } = await createTestApp(
		["*"],
	);
	const { temporaryPassword } = await createUser(db, {
		...boris,
		permissions: ["users:read"],
	});
	const firstCookie = await startSession("boris", temporaryPassword);
	const secondLogin = await logIn("boris", PASSWORD);
	const secondCookie = secondLogin.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
	expect((await listUsers(secondCookie)).status).toBe(200);

	const response = await setActive(2, "deactivate");

	expect(response.status).toBe(200);
	expect(response.body).toEqual({
		id: 2,
		username: "boris",
		name: "Boris Brown",
		active: false,
		permissions: ["users:read"],
		mustChangePassword: false,
	});
	expect((await listUsers()).body[1]).toEqual(response.body);
	for (const cookie of [firstCookie, secondCookie]) {
		const denied = await listUsers(cookie);
		expect(denied.status).toBe(401);
		expect(denied.body.error.code).toBe("UNAUTHENTICATED");
	}
});

test("the login of a Deactivated User fails like a wrong password", async () => {
	const { db, logIn, logLines, setActive } = await createTestApp(["*"]);
	const { temporaryPassword } = await createUser(db, boris);
	await setActive(2, "deactivate");
	logLines.length = 0;
	vi.mocked(scrypt).mockClear();

	const correctPassword = await logIn("boris", temporaryPassword);
	const hashes = vi.mocked(scrypt).mock.calls.length;
	const wrongPassword = await logIn("boris", "wrong password");
	expect(correctPassword.status).toBe(401);
	expect(correctPassword.body.error.code).toBe("INVALID_CREDENTIALS");
	expect(correctPassword.body).toEqual(wrongPassword.body);
	expect(correctPassword.get("Set-Cookie")).toBeUndefined();
	expect(hashes).toBe(1);
	const reasons = logLines
		.map((line) => JSON.parse(line).reason)
		.filter((reason) => reason !== undefined);
	expect(reasons).toEqual(["Deactivated User", "wrong password"]);
});

test("activation restores access with the existing password, but not the old Sessions", async () => {
	const { db, listUsers, logIn, setActive, startSession } = await createTestApp(
		["*"],
	);
	const { temporaryPassword } = await createUser(db, {
		...boris,
		permissions: ["users:read"],
	});
	const oldCookie = await startSession("boris", temporaryPassword);
	await setActive(2, "deactivate");

	const response = await setActive(2, "activate");

	expect(response.status).toBe(200);
	expect(response.body).toMatchObject({ id: 2, active: true });
	expect((await listUsers()).body[1]).toEqual(response.body);
	expect((await listUsers(oldCookie)).status).toBe(401);
	const login = await logIn("boris", PASSWORD);
	expect(login.status).toBe(200);
	const cookie = login.get("Set-Cookie")?.[0]?.split(";")[0];
	expect((await listUsers(cookie)).status).toBe(200);
});

const ACTIONS = ["deactivate", "activate"] as const;

test.each(ACTIONS)(
	"a User without users:set-active cannot %s",
	async (action) => {
		const { db, listUsers, setActive } = await createTestApp(["users:read"]);
		await createUser(db, boris);

		const response = await setActive(2, action);

		expect(response.status).toBe(403);
		expect(response.body).toEqual(forbidden);
		expect((await listUsers()).body[1].active).toBe(true);
	},
);

test.each(ACTIONS)("a User can %s only Users they Cover", async (action) => {
	const { db, listUsers, setActive } = await createTestApp([
		"users:read",
		"users:set-active",
	]);
	await createUser(db, { ...boris, permissions: ["users:create"] });
	await createUser(db, {
		username: "clara",
		name: "Clara Jones",
		permissions: ["users:read", "users:set-active"],
	});
	const activeBefore = action === "deactivate";
	db.update(users)
		.set({ active: activeBefore })
		.where(ne(users.username, "anna"))
		.run();

	const denied = await setActive(2, action);
	expect(denied.status).toBe(403);
	expect(denied.body).toEqual({
		error: {
			code: "FORBIDDEN",
			message: "This User has Permissions that you do not hold",
		},
	});
	expect((await setActive(3, action)).status).toBe(200);

	const [, uncovered, covered] = (await listUsers()).body;
	expect(uncovered.active).toBe(activeBefore);
	expect(covered.active).toBe(!activeBefore);
});

test("the last active Administrator cannot be deactivated, also by themselves", async () => {
	const { db, listUsers, setActive } = await createTestApp(["*"]);
	const last = {
		error: {
			code: "LAST_ADMINISTRATOR",
			message: "The last active Administrator cannot be deactivated",
		},
	};
	await createUser(db, { ...boris, permissions: ["*"] });
	expect((await setActive(2, "deactivate")).status).toBe(200);

	const response = await setActive(1, "deactivate");
	expect(response.status).toBe(409);
	expect(response.body).toEqual(last);
	expect((await listUsers()).body[0].active).toBe(true);

	await setActive(2, "activate");
	expect((await setActive(1, "deactivate")).status).toBe(200);
	expect((await listUsers()).status).toBe(401);
});

test("repeating an action succeeds without a change", async () => {
	const { db, listUsers, setActive } = await createTestApp(["*"]);
	await createUser(db, { ...boris, permissions: ["*"] });

	for (const action of ACTIONS) {
		const first = await setActive(2, action);
		const second = await setActive(2, action);
		expect(second.status).toBe(200);
		expect(second.body).toEqual(first.body);
		expect((await listUsers()).body[1]).toEqual(first.body);
	}
});

test.each(ACTIONS)("an unknown User cannot be found to %s", async (action) => {
	const { setActive } = await createTestApp(["*"]);

	for (const id of ["999", "0", "anna"]) {
		const response = await setActive(id, action);
		expect(response.status).toBe(404);
		expect(response.body).toEqual({
			error: { code: "NOT_FOUND", message: "User not found" },
		});
	}
});

test.each(ACTIONS)(
	"%s is logged with actor, action and target",
	async (action) => {
		const { db, logLines, setActive } = await createTestApp(["*"]);
		await createUser(db, boris);
		logLines.length = 0;

		await setActive(2, action);

		const entries = logLines
			.map((line) => JSON.parse(line))
			.filter((entry) => entry.action !== undefined);
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({
			level: 30,
			actor: { id: 1, username: "anna" },
			action: `user.${action}`,
		});
		expect(entries[0].target).toEqual({ id: 2, username: "boris" });
	},
);

// Changed in the database, because the mock of `scrypt` cannot wait for a request.
test("an actor who is deactivated while the request runs cannot create a User", async () => {
	const { db, postUser } = await createTestApp(["*"]);
	const { scrypt: originalScrypt } =
		await vi.importActual<typeof import("node:crypto")>("node:crypto");
	vi.mocked(scrypt).mockImplementationOnce((...args) => {
		db.update(users).set({ active: false }).run();
		originalScrypt(...args);
	});

	const response = await postUser(boris);

	expect(response.status).toBe(401);
	expect(response.body.error.code).toBe("UNAUTHENTICATED");
	expect(db.select().from(users).all()).toHaveLength(1);
});

test("an actor who is deactivated before the body is read cannot change Permissions", async () => {
	const { db, putPermissions } = await createTestApp(["*"]);
	await createUser(db, boris);
	const originalParse = JSON.parse;
	const parse = vi.spyOn(JSON, "parse");
	onTestFinished(() => parse.mockRestore());
	parse.mockImplementationOnce((...args) => {
		db.update(users).set({ active: false }).run();
		return originalParse(...args);
	});

	const response = await putPermissions(2, ["users:read"]);

	expect(response.status).toBe(401);
	expect(db.select().from(userPermissions).all()).toEqual([
		{ userId: 1, permission: "*" },
	]);
});

test("a login fails if the User is deactivated while the password is checked", async () => {
	const { db, logIn } = await createTestApp(["*"]);
	const { scrypt: originalScrypt } =
		await vi.importActual<typeof import("node:crypto")>("node:crypto");
	vi.mocked(scrypt).mockImplementationOnce((...args) => {
		db.update(users).set({ active: false }).run();
		originalScrypt(...args);
	});

	const response = await logIn("anna", PASSWORD);

	expect(response.status).toBe(401);
	expect(response.body.error.code).toBe("INVALID_CREDENTIALS");
	expect(response.get("Set-Cookie")).toBeUndefined();
});

test("a User who is deactivated during a password change keeps the existing password", async () => {
	const { app, db, logIn } = await createTestApp(["*"]);
	const login = await logIn("anna", PASSWORD);
	const { scrypt: originalScrypt } =
		await vi.importActual<typeof import("node:crypto")>("node:crypto");
	vi.mocked(scrypt).mockImplementationOnce((...args) => {
		db.update(users).set({ active: false }).run();
		originalScrypt(...args);
	});

	const response = await request(app)
		.put("/me/password")
		.set("Cookie", login.get("Set-Cookie")?.[0]?.split(";")[0] ?? "")
		.send({ currentPassword: PASSWORD, newPassword: "another password" });

	expect(response.status).toBe(401);
	expect(response.body.error.code).toBe("UNAUTHENTICATED");
	db.update(users).set({ active: true }).run();
	expect((await logIn("anna", PASSWORD)).status).toBe(200);
});

test("a reset returns a Temporary Password, ends all Sessions and disables the old password", async () => {
	const { db, listUsers, logIn, resetPassword, startSession } =
		await createTestApp(["*"]);
	const { temporaryPassword: firstPassword } = await createUser(db, {
		...boris,
		permissions: ["users:read"],
	});
	const firstCookie = await startSession("boris", firstPassword);
	const secondLogin = await logIn("boris", PASSWORD);
	const secondCookie = secondLogin.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
	expect((await listUsers(secondCookie)).status).toBe(200);

	const response = await resetPassword(2);

	expect(response.status).toBe(200);
	expect(response.body).toEqual({ temporaryPassword: expect.any(String) });
	for (const cookie of [firstCookie, secondCookie]) {
		expect((await listUsers(cookie)).status).toBe(401);
	}
	expect((await listUsers()).status).toBe(200);
	expect((await logIn("boris", PASSWORD)).status).toBe(401);
	const { temporaryPassword } = response.body;
	const login = await logIn("boris", temporaryPassword);
	expect(login.status).toBe(200);
	expect(login.body.mustChangePassword).toBe(true);
	const cookie = login.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
	const denied = await listUsers(cookie);
	expect(denied.status).toBe(403);
	expect(denied.body.error.code).toBe("PASSWORD_CHANGE_REQUIRED");
	const newCookie = await startSession("boris", temporaryPassword);
	expect((await listUsers(newCookie)).status).toBe(200);
});

test("a User without users:reset-password cannot reset a password", async () => {
	const { db, logIn, resetPassword } = await createTestApp(["users:read"]);
	const { temporaryPassword } = await createUser(db, boris);

	const response = await resetPassword(2);

	expect(response.status).toBe(403);
	expect(response.body).toEqual(forbidden);
	expect((await logIn("boris", temporaryPassword)).status).toBe(200);
});

test("a User can reset the passwords only of Users they Cover", async () => {
	const { db, logIn, resetPassword } = await createTestApp([
		"users:reset-password",
	]);
	const { temporaryPassword } = await createUser(db, {
		...boris,
		permissions: ["users:read"],
	});
	await createUser(db, {
		username: "clara",
		name: "Clara Jones",
		permissions: ["users:reset-password"],
	});

	const denied = await resetPassword(2);

	expect(denied.status).toBe(403);
	expect(denied.body).toEqual({
		error: {
			code: "FORBIDDEN",
			message: "This User has Permissions that you do not hold",
		},
	});
	expect((await logIn("boris", temporaryPassword)).status).toBe(200);
	expect((await resetPassword(3)).status).toBe(200);
});

test("Administrators can reset each other's passwords, but not their own", async () => {
	const { db, listUsers, logIn, resetPassword, startSession } =
		await createTestApp(["*"]);
	await createUser(db, { ...boris, permissions: ["*"] });

	const own = await resetPassword(1);
	expect(own.status).toBe(403);
	expect(own.body.error.code).toBe("FORBIDDEN");
	expect((await listUsers()).status).toBe(200);
	expect((await logIn("anna", PASSWORD)).status).toBe(200);

	const { temporaryPassword } = (await resetPassword(2)).body;
	const borisCookie = await startSession("boris", temporaryPassword);
	expect((await resetPassword(1, borisCookie)).status).toBe(200);
});

test("an unknown User cannot be found to reset a password", async () => {
	const { resetPassword } = await createTestApp(["*"]);

	for (const id of ["999", "0", "anna"]) {
		const response = await resetPassword(id);
		expect(response.status).toBe(404);
		expect(response.body).toEqual({
			error: { code: "NOT_FOUND", message: "User not found" },
		});
	}
});

test("a Temporary Password from a reset works for 24 hours", async () => {
	const { db, logIn, resetPassword } = await createTestApp(["*"]);
	await createUser(db, boris);
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2100-03-01T10:00:00Z") });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	const login = await logIn("anna", PASSWORD);
	const cookie = login.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
	const { temporaryPassword } = (await resetPassword(2, cookie)).body;

	vi.setSystemTime(new Date("2100-03-02T09:59:59Z"));
	expect((await logIn("boris", temporaryPassword)).status).toBe(200);
	vi.setSystemTime(new Date("2100-03-02T10:00:00Z"));
	expect((await logIn("boris", temporaryPassword)).status).toBe(401);
});

test("a reset does not activate a Deactivated User", async () => {
	const { db, listUsers, logIn, resetPassword, setActive } =
		await createTestApp(["*"]);
	await createUser(db, boris);
	await setActive(2, "deactivate");

	const response = await resetPassword(2);

	expect(response.status).toBe(200);
	const { temporaryPassword } = response.body;
	expect((await listUsers()).body[1].active).toBe(false);
	expect((await logIn("boris", temporaryPassword)).status).toBe(401);
	await setActive(2, "activate");
	expect((await logIn("boris", temporaryPassword)).status).toBe(200);
});

test("a reset is logged with actor, action and target, without the password", async () => {
	const { db, logLines, resetPassword } = await createTestApp(["*"]);
	await createUser(db, boris);
	logLines.length = 0;

	const { temporaryPassword } = (await resetPassword(2)).body;

	const entries = logLines
		.map((line) => JSON.parse(line))
		.filter((entry) => entry.action !== undefined);
	expect(entries).toHaveLength(1);
	expect(entries[0]).toMatchObject({
		level: 30,
		actor: { id: 1, username: "anna" },
		action: "user.reset-password",
	});
	expect(entries[0].target).toEqual({ id: 2, username: "boris" });
	expect(logLines.join("")).not.toContain(temporaryPassword);
	expect(logLines.join("")).not.toContain("scrypt");
});

// Changed in the database, because the mock of `scrypt` cannot wait for a request.
test.each([
	["is deactivated", { active: false }, 401, "UNAUTHENTICATED"],
	["loses Permissions", undefined, 403, "FORBIDDEN"],
])(
	"an actor who %s while the request runs cannot reset a password",
	async (_case, change, status, code) => {
		const { db, logIn, resetPassword } = await createTestApp(["*"]);
		const { temporaryPassword } = await createUser(db, {
			...boris,
			permissions: ["users:read"],
		});
		const { scrypt: originalScrypt } =
			await vi.importActual<typeof import("node:crypto")>("node:crypto");
		vi.mocked(scrypt).mockImplementationOnce((...args) => {
			if (change) {
				db.update(users).set(change).where(eq(users.username, "anna")).run();
			} else {
				db.delete(userPermissions).where(eq(userPermissions.userId, 1)).run();
			}
			originalScrypt(...args);
		});

		const response = await resetPassword(2);

		expect(response.status).toBe(status);
		expect(response.body.error.code).toBe(code);
		expect((await logIn("boris", temporaryPassword)).status).toBe(200);
	},
);

const SESSION_ENDS = [
	["ends", false],
	["is replaced by a new login", true],
] as const;

/** Ends all Sessions of `anna`, as a password reset does, and can start a new one. */
function endSessions(db: Database, loginAgain: boolean) {
	db.delete(sessions).run();
	if (loginAgain) {
		createSession(db, 1);
	}
}

function readActions(logLines: string[]) {
	return logLines
		.map((line) => JSON.parse(line).action)
		.filter((action) => action !== undefined);
}

test.each(SESSION_ENDS)(
	"an actor whose Session %s while the request runs cannot create a User",
	async (_case, loginAgain) => {
		const { db, logLines, postUser } = await createTestApp(["*"]);
		const { scrypt: originalScrypt } =
			await vi.importActual<typeof import("node:crypto")>("node:crypto");
		vi.mocked(scrypt).mockImplementationOnce((...args) => {
			endSessions(db, loginAgain);
			originalScrypt(...args);
		});
		logLines.length = 0;

		const response = await postUser(boris);

		expect(response.status).toBe(401);
		expect(response.body).toEqual(unauthenticated);
		expect(db.select().from(users).all()).toHaveLength(1);
		expect(readActions(logLines)).toEqual([]);
	},
);

test.each(SESSION_ENDS)(
	"an actor whose Session %s before the body is read cannot change Permissions",
	async (_case, loginAgain) => {
		const { db, logLines, putPermissions } = await createTestApp(["*"]);
		await createUser(db, boris);
		const originalParse = JSON.parse;
		const parse = vi.spyOn(JSON, "parse");
		onTestFinished(() => parse.mockRestore());
		// The body is parsed after the authentication.
		parse.mockImplementationOnce((...args) => {
			endSessions(db, loginAgain);
			return originalParse(...args);
		});
		logLines.length = 0;

		const response = await putPermissions(2, ["users:read"]);

		expect(response.status).toBe(401);
		expect(response.body).toEqual(unauthenticated);
		expect(db.select().from(userPermissions).all()).toEqual([
			{ userId: 1, permission: "*" },
		]);
		expect(readActions(logLines)).toEqual([]);
	},
);

test.each(SESSION_ENDS)(
	"an actor whose Session %s while the request runs cannot reset a password",
	async (_case, loginAgain) => {
		const { db, logIn, logLines, resetPassword } = await createTestApp(["*"]);
		const { temporaryPassword } = await createUser(db, boris);
		const { scrypt: originalScrypt } =
			await vi.importActual<typeof import("node:crypto")>("node:crypto");
		vi.mocked(scrypt).mockImplementationOnce((...args) => {
			endSessions(db, loginAgain);
			originalScrypt(...args);
		});
		logLines.length = 0;

		const response = await resetPassword(2);

		expect(response.status).toBe(401);
		expect(response.body).toEqual(unauthenticated);
		expect(readActions(logLines)).toEqual([]);
		expect((await logIn("boris", temporaryPassword)).status).toBe(200);
	},
);

test("an actor whose Session ends does not learn whether a User exists", async () => {
	const { db, resetPassword } = await createTestApp(["*"]);
	const { scrypt: originalScrypt } =
		await vi.importActual<typeof import("node:crypto")>("node:crypto");
	vi.mocked(scrypt).mockImplementationOnce((...args) => {
		endSessions(db, false);
		originalScrypt(...args);
	});

	const response = await resetPassword(999);

	expect(response.status).toBe(401);
	expect(response.body).toEqual(unauthenticated);
});
