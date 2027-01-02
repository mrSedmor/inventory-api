import express, { type Router } from "express";
import request from "supertest";
import { expect, test, vi } from "vitest";
import { z } from "zod";
import { errorHandler } from "../../errors.ts";
import { createProtectedRouter } from "./protected-router.ts";

/** A description that says nothing about the case of a test. */
const docs = {
	summary: "Товар",
	description: "Товар.",
	tag: "Товари",
	response: { status: 200, description: "Готово." },
};

/** Builds an app with the router, as if a User had sent the request with a Session. */
function createTestApp(
	router: Router,
	mustChangePassword: boolean,
	permissions: string[] = [],
) {
	const app = express();
	app.use((_req, res, next) => {
		res.locals.user = { mustChangePassword, permissions };
		next();
	});
	app.use(router);
	app.use(errorHandler);
	return app;
}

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
	"a %s route without a description is an error at startup",
	(method) => {
		const { router, endpoints, ...register } = createProtectedRouter();
		const message = `${method.toUpperCase()} /items must have a description for the API documentation`;

		expect(() => {
			// @ts-expect-error The options are missing.
			register[method]("/items", [], () => {});
		}).toThrow(message);
		expect(() => {
			// @ts-expect-error The description is missing.
			register[method]("/items", [], () => {}, {});
		}).toThrow(message);
		expect(() => {
			register[method]("/items", [], () => {}, {
				// @ts-expect-error The description is incomplete.
				docs: { summary: "Товар" },
			});
		}).toThrow(message);
		expect(router.stack).toEqual([]);
		expect(endpoints).toEqual([]);
	},
);

test.each(["get", "post", "put"] as const)(
	"without Permissions, a %s route runs with an empty list and is denied with a non-empty one",
	async (method) => {
		const protectedRouter = createProtectedRouter();
		const deniedHandler = vi.fn();
		protectedRouter[method](
			"/open",
			[],
			(_req, res) => {
				res.json("done");
			},
			{ docs },
		);
		protectedRouter[method]("/closed", ["users:read"], deniedHandler, { docs });
		const app = createTestApp(protectedRouter.router, false);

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

test("a User must hold all Permissions of a route", async () => {
	const { get, router } = createProtectedRouter();
	get(
		"/both",
		["users:read", "users:create"],
		(_req, res) => {
			res.json("done");
		},
		{ docs },
	);

	const one = createTestApp(router, false, ["users:read"]);
	const both = createTestApp(router, false, ["users:read", "users:create"]);

	expect((await request(one).get("/both")).status).toBe(403);
	expect((await request(both).get("/both")).status).toBe(200);
});

test.each(["get", "post", "put"] as const)(
	"a %s route is closed to a User with a Temporary Password unless it states otherwise",
	async (method) => {
		const protectedRouter = createProtectedRouter();
		const deniedHandler = vi.fn();
		protectedRouter[method]("/default", [], deniedHandler, { docs });
		protectedRouter[method]("/closed", ["users:read"], deniedHandler, { docs });
		protectedRouter[method](
			"/allowed",
			[],
			(_req, res) => {
				res.json("done");
			},
			{ allowTemporaryPassword: true, docs },
		);
		const app = createTestApp(protectedRouter.router, true);

		for (const path of ["/default", "/closed"]) {
			const response = await request(app)[method](path);
			expect(response.status).toBe(403);
			expect(response.body).toEqual({
				error: {
					code: "PASSWORD_CHANGE_REQUIRED",
					message: "Replace the Temporary Password first",
				},
			});
		}
		expect(deniedHandler).not.toHaveBeenCalled();
		const allowed = await request(app)[method]("/allowed");
		expect(allowed.status).toBe(200);
	},
);

test.each(["post", "put"] as const)(
	"a %s route with a body schema checks the JSON, the Permissions and then the body",
	async (method) => {
		const handler = vi.fn();
		const { router, ...register } = createProtectedRouter();
		register[method](
			"/items",
			["users:create"],
			(req, res) => {
				handler(req.body.name);
				res.json(req.body);
			},
			{ body: z.object({ name: z.string().trim() }), docs },
		);
		const denied = createTestApp(router, false);
		const allowed = createTestApp(router, false, ["users:create"]);
		async function send(app: typeof denied, body: string) {
			const response = await request(app)
				[method]("/items")
				.set("Content-Type", "application/json")
				.send(body);
			return [response.status, response.body.error?.code];
		}

		expect(await send(denied, "{")).toEqual([400, "VALIDATION_ERROR"]);
		expect(await send(denied, "{}")).toEqual([403, "FORBIDDEN"]);
		expect(await send(allowed, "{}")).toEqual([400, "VALIDATION_ERROR"]);
		expect(handler).not.toHaveBeenCalled();
		expect(await send(allowed, '{"name":" Box "}')).toEqual([200, undefined]);
		expect(handler).toHaveBeenCalledWith("Box");
	},
);
