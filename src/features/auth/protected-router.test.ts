import express from "express";
import request from "supertest";
import { expect, test, vi } from "vitest";
import { errorHandler } from "../../errors.ts";
import { createProtectedRouter } from "./protected-router.ts";

// These cases are about mistakes in code or routes that do not exist yet,
// so they register a route directly.

test("a route without a list of Permissions is an error at startup", () => {
	const { get } = createProtectedRouter();

	expect(() => {
		// @ts-expect-error The list is missing.
		get("/items", () => {});
	}).toThrow("GET /items must state its list of required Permissions");
	expect(() => {
		// @ts-expect-error A handler is not a Permission.
		get("/items", [() => {}], () => {});
	}).toThrow("GET /items must state its list of required Permissions");
	expect(() => {
		// @ts-expect-error The Permission is misspelled.
		get("/items", ["user:read"], () => {});
	}).toThrow("GET /items must state its list of required Permissions");
});

test.each(["get", "post", "put"] as const)(
	"a %s route runs with an empty list and is denied with a non-empty one",
	async (method) => {
		const protectedRouter = createProtectedRouter();
		const deniedHandler = vi.fn();
		protectedRouter[method]("/open", [], (_req, res) => {
			res.json("done");
		});
		protectedRouter[method]("/closed", ["users:read"], deniedHandler);
		const app = express();
		app.use(protectedRouter.router);
		app.use(errorHandler);

		const open = await request(app)[method]("/open");
		const closed = await request(app)[method]("/closed");

		expect(open.status).toBe(200);
		expect(closed.status).toBe(403);
		expect(closed.body).toEqual({
			error: { code: "FORBIDDEN", message: "Permission denied" },
		});
		expect(deniedHandler).not.toHaveBeenCalled();
	},
);
