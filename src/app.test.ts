import { pino } from "pino";
import request from "supertest";
import { expect, onTestFinished, test, vi } from "vitest";
import { createCheckedApp } from "./checked-app.ts";
import { openDatabase } from "./db/database.ts";
import { createUser } from "./features/users/users.ts";

function createTestApp() {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});
	return {
		app: createCheckedApp({ db, logger: pino({ level: "silent" }) }),
		db,
	};
}

async function createTestAppWithSession() {
	const { app, db } = createTestApp();
	const { temporaryPassword } = await createUser(db, {
		username: "anna",
		name: "Anna Smith",
		permissions: [],
	});
	const login = await request(app)
		.post("/auth/login")
		.send({ username: "anna", password: temporaryPassword });
	return { app, cookie: login.get("Set-Cookie")?.[0]?.split(";")[0] ?? "" };
}

test.each([
	["get", "/me"],
	["get", "/no-such-path"],
	["post", "/no-such-path"],
	["options", "/me"],
	["get", "/auth/login"],
	["get", "/auth/no-such-path"],
	["get", "/health/no-such-path"],
] as const)("%s %s returns 401 without a Session", async (method, path) => {
	const response = await request(createTestApp().app)[method](path);

	expect(response.status).toBe(401);
	expect(response.body).toEqual({
		error: { code: "UNAUTHENTICATED", message: "Authentication required" },
	});
});

test.each([
	"__Host-session=",
	`__Host-session=${"a".repeat(43)}`,
	"session=abc",
])("the cookie %j does not give access", async (cookie) => {
	const { app } = await createTestAppWithSession();

	const response = await request(app).get("/me").set("Cookie", cookie);

	expect(response.status).toBe(401);
});

test("an unknown path returns 404 with a Session", async () => {
	const { app, cookie } = await createTestAppWithSession();

	const response = await request(app)
		.get("/no-such-path")
		.set("Cookie", cookie);

	expect(response.status).toBe(404);
	expect(response.body).toEqual({
		error: { code: "NOT_FOUND", message: "Resource not found" },
	});
});

test("an unexpected error in a route returns 500 in the shared error format", async () => {
	const { app } = createTestApp();
	// No real route can fail yet, so the first attempt to respond throws.
	vi.spyOn(app.response, "json").mockImplementationOnce(() => {
		throw new Error("secret detail");
	});

	const response = await request(app).get("/health");

	expect(response.status).toBe(500);
	expect(response.body).toEqual({
		error: { code: "INTERNAL_ERROR", message: "Internal server error" },
	});
});
