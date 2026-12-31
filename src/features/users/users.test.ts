import { scrypt } from "node:crypto";
import { eq } from "drizzle-orm";
import request from "supertest";
import { expect, onTestFinished, test, vi } from "vitest";
import { createApp } from "../../app.ts";
import { openDatabase } from "../../db/database.ts";
import { userPermissions, users } from "../../db/schema.ts";
import { createLogger } from "../../logger.ts";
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
	const app = createApp({ db, logger });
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

	return {
		db,
		listUsers,
		logIn,
		logLines,
		postUser,
		putPermissions,
		startSession,
	};
}

const forbidden = {
	error: { code: "FORBIDDEN", message: "Permission denied" },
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

// No endpoint deactivates Users yet, so the flag is set in the database.
test("a Deactivated User does not count as the last active Administrator", async () => {
	const { db, putPermissions } = await createTestApp(["*"]);
	await createUser(db, { ...boris, permissions: ["*"] });
	db.update(users).set({ active: false }).where(eq(users.id, 2)).run();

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
