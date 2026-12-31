import express from "express";
import request from "supertest";
import { expect, test } from "vitest";
import { errorHandler } from "./errors.ts";
import { createLogger, createRequestLogger } from "./logger.ts";

function createFailingApp() {
	const lines: string[] = [];
	const logger = createLogger("info", { write: (line) => lines.push(line) });
	const app = express();
	app.use(createRequestLogger(logger));
	app.get("/boom", () => {
		throw new Error("secret detail");
	});
	app.use(errorHandler);
	return { app, lines };
}

test("an unexpected error returns 500 without details", async () => {
	const { app } = createFailingApp();

	const response = await request(app).get("/boom");

	expect(response.status).toBe(500);
	expect(response.body).toEqual({
		error: { code: "INTERNAL_ERROR", message: "Internal server error" },
	});
});

test("a failed request is logged once with the full error and no credentials", async () => {
	const { app, lines } = createFailingApp();

	await request(app)
		.get("/boom")
		.set("Authorization", "Bearer my-token")
		.set("Cookie", "session=my-session");

	expect(lines).toHaveLength(1);
	const [line = ""] = lines;
	expect(JSON.parse(line)).toMatchObject({
		level: 50,
		err: {
			message: "secret detail",
			stack: expect.stringContaining("errors.test.ts"),
		},
	});
	expect(line).not.toContain("my-token");
	expect(line).not.toContain("my-session");
});
