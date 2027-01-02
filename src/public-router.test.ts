import express from "express";
import request from "supertest";
import { expect, test, vi } from "vitest";
import { z } from "zod";
import { errorHandler } from "./errors.ts";
import { createPublicRouter } from "./public-router.ts";

// Registers routes directly, because no real route has all of these cases.

/** A description that says nothing about the case of a test. */
const docs = {
	summary: "Товар",
	description: "Товар.",
	tag: "Товари",
	response: { status: 200, description: "Готово." },
};

const bodySchema = z.object({ name: z.string().trim() });

test.each(["get", "post"] as const)(
	"a public %s route without a description is an error at startup",
	(method) => {
		const { router, endpoints, ...register } = createPublicRouter();
		const message = `${method.toUpperCase()} /items must have a description for the API documentation`;

		expect(() => {
			// @ts-expect-error The options are missing.
			register[method]("/items", () => {});
		}).toThrow(message);
		expect(() => {
			// @ts-expect-error The description is missing.
			register[method]("/items", () => {}, {});
		}).toThrow(message);
		expect(router.stack).toEqual([]);
		expect(endpoints).toEqual([]);
	},
);

test.each(["get", "post"] as const)(
	"a public %s route without a body schema runs without a Session",
	async (method) => {
		const routes = createPublicRouter();
		routes[method](
			"/open",
			(_req, res) => {
				res.json("done");
			},
			{ docs },
		);
		const app = express().use(routes.router);

		const response = await request(app)[method]("/open");

		expect(response.status).toBe(200);
	},
);

test("a public route with a body schema gets only valid, transformed data", async () => {
	const handler = vi.fn();
	const routes = createPublicRouter();
	routes.post(
		"/items",
		(req, res) => {
			handler(req.body.name);
			res.json(req.body);
		},
		{ body: bodySchema, docs },
	);
	const app = express().use(routes.router).use(errorHandler);

	const invalid = await request(app).post("/items").send({ name: 1 });
	expect(invalid.status).toBe(400);
	expect(invalid.body.error.code).toBe("VALIDATION_ERROR");
	expect(handler).not.toHaveBeenCalled();

	const valid = await request(app)
		.post("/items")
		.send({ name: " Box ", extra: true });
	expect(valid.status).toBe(200);
	expect(valid.body).toEqual({ name: "Box" });
});
