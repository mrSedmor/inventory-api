import express, { type Request, type Response } from "express";
import { pino } from "pino";
import request from "supertest";
import { expect, onTestFinished, test, vi } from "vitest";
import { z } from "zod";
import { checkResponses, createCheckedApp } from "./checked-app.ts";
import { openDatabase } from "./db/database.ts";
import { createPublicRouter } from "./public-router.ts";

const itemSchema = z
	.object({ id: z.int(), tags: z.array(z.object({ name: z.string() })) })
	.meta({ id: "CheckedItem" });

const ITEM = { id: 1, tags: [{ name: "new" }] };

/** Describes `GET /items/:id` and `POST /items`, and answers all requests with the handler. */
function createItemsApp(handler: (req: Request, res: Response) => unknown) {
	const routes = createPublicRouter();
	const docs = { summary: "Товар", description: "Товар.", tag: "Товари" };
	routes.get("/items/:id", handler, {
		docs: {
			...docs,
			response: { status: 200, description: "Готово.", body: itemSchema },
			errors: { 404: { NOT_FOUND: "Немає." }, 409: { TAKEN: "Зайнято." } },
		},
	});
	routes.post("/items", handler, {
		docs: { ...docs, response: { status: 200, description: "Готово." } },
	});
	return checkResponses(
		express().use(routes.router).use(handler),
		routes.endpoints,
	);
}

/** Sends a request that gets the given response, and returns the differences found. */
async function findDifferences(
	status: number,
	body?: unknown,
	method: "get" | "post" | "head" | "options" | "put" = "get",
	path = "/items/7?full=1",
) {
	const { app, differences } = createItemsApp((_req, res) => {
		res.status(status);
		if (body === undefined) {
			res.end();
		} else {
			res.json(body);
		}
	});
	await request(app)[method](path);
	return differences;
}

function errorBody(code: string) {
	return { error: { code, message: "Message" } };
}

test.each([
	["the documented body", 200, ITEM],
	["a documented error", 404, errorBody("NOT_FOUND")],
	["an unexpected error", 500, errorBody("INTERNAL_ERROR")],
])("%s is accepted", async (_case, status, body) => {
	expect(await findDifferences(status, body)).toEqual([]);
});

test.each([
	["an undocumented status", 418, errorBody("TEAPOT"), "status"],
	["an undocumented successful status", 201, ITEM, "status"],
	["an undocumented error code", 404, errorBody("GONE"), '"GONE"'],
	["a code of another status", 404, errorBody("TAKEN"), '"TAKEN"'],
	["an undocumented code of a 500", 500, errorBody("BROKEN"), '"BROKEN"'],
	["an error in another format", 404, { code: "NOT_FOUND" }, "error"],
	[
		"an extra field in an error",
		404,
		{ error: { ...errorBody("NOT_FOUND").error, stack: "x" } },
		'"stack"',
	],
	["a missing field", 200, { id: 1 }, "tags"],
	["an extra field", 200, { ...ITEM, color: "red" }, '"color"'],
	[
		"an extra nested field",
		200,
		{ id: 1, tags: [{ name: "new", color: "red" }] },
		'"color"',
	],
	["a wrongly typed field", 200, { ...ITEM, id: "1" }, "id"],
	["a missing body", 200, undefined, "JSON"],
])("%s is a difference", async (_case, status, body, detail) => {
	const differences = await findDifferences(status, body);

	expect(differences).toHaveLength(1);
	expect(differences[0]).toMatch(
		new RegExp(`^GET /items/7 returned ${status}: `),
	);
	expect(differences[0]).toContain(detail);
});

test("a body is a difference if the description has none", async () => {
	expect(await findDifferences(200, undefined, "post", "/items")).toEqual([]);

	const differences = await findDifferences(200, ITEM, "post", "/items");

	expect(differences).toEqual([expect.stringContaining("body")]);
});

test.each([
	["get", "/no-such-path"],
	["get", "/items/7/parts"],
	["put", "/items/7"],
	["head", "/items/7"],
	["options", "/items/7"],
] as const)("%s %s is not checked", async (method, path) => {
	expect(await findDifferences(418, {}, method, path)).toEqual([]);
});

test.each(["/items/7/", "/ITEMS/7"])(
	"%s is checked, because Express accepts it for the same route",
	async (path) => {
		expect(await findDifferences(418, {}, "get", path)).toHaveLength(1);
	},
);

function createRealApp() {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});
	return createCheckedApp({ db, logger: pino({ level: "silent" }) });
}

test("the application works without differences", async () => {
	const response = await request(createRealApp()).get("/health");

	expect(response.status).toBe(200);
});

test.fails("a difference in the application fails the test", async () => {
	const app = createRealApp();
	vi.spyOn(app.response, "json").mockImplementationOnce(function (
		this: Response,
	) {
		return this.send('{"status":"ok","extra":true}');
	});

	await request(app).get("/health");
});
