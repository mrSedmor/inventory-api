import { pino } from "pino";
import request from "supertest";
import { expect, onTestFinished, test, vi } from "vitest";
import { createApp } from "./app.ts";
import { openDatabase } from "./db/database.ts";

function createTestApp() {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});
	return createApp({ db, logger: pino({ level: "silent" }) });
}

test("an unknown path returns 404 in the shared error format", async () => {
	const response = await request(createTestApp()).get("/no-such-path");

	expect(response.status).toBe(404);
	expect(response.body).toEqual({
		error: { code: "NOT_FOUND", message: "Resource not found" },
	});
});

test("an unexpected error in a route returns 500 in the shared error format", async () => {
	const app = createTestApp();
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
