import { Validator } from "@seriousme/openapi-schema-validator";
import express from "express";
import { pino } from "pino";
import request from "supertest";
import { expect, onTestFinished, test } from "vitest";
import { parse } from "yaml";
import { z } from "zod";
import { type AppDependencies, createApp } from "../../app.ts";
import { openDatabase } from "../../db/database.ts";
import type { Endpoint } from "../../endpoint.ts";
import { createPublicRouter } from "../../public-router.ts";
import { createProtectedRouter } from "../auth/protected-router.ts";
import { createUser } from "../users/users.ts";
import { createApiDocsRouter } from "./api-docs.router.ts";

function createTestApp(apiDocs?: AppDependencies["apiDocs"]) {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});
	const app = createApp({ db, logger: pino({ level: "silent" }), apiDocs });

	/** Logs a new User in and returns the value for the `Cookie` request header. */
	async function startSession() {
		const { temporaryPassword } = await createUser(db, {
			username: "anna",
			name: "Anna Smith",
			permissions: [],
		});
		const login = await request(app)
			.post("/auth/login")
			.send({ username: "anna", password: temporaryPassword });
		return login.get("Set-Cookie")?.[0]?.split(";")[0] ?? "";
	}

	return { app, startSession };
}

/** Reads the document and checks that it is valid OpenAPI 3.1. */
async function readDocument(app: express.Express) {
	// `supertest` does not know that YAML is text.
	const response = await request(app).get("/openapi.yaml").responseType("blob");
	expect(response.status).toBe(200);
	expect(response.type).toBe("application/yaml");
	const document = parse(response.body.toString("utf8"));
	expect(document.openapi).toMatch(/^3\.1\./);
	expect(await new Validator().validate(document)).toEqual({ valid: true });
	return document;
}

/** Documents routes that no real endpoint has yet. */
function documentRoutes(endpoints: readonly Endpoint[]) {
	return readDocument(express().use(createApiDocsRouter(endpoints)));
}

test("the document is valid and describes the endpoints without a Session", async () => {
	const { app } = createTestApp(createApiDocsRouter);

	const { paths } = await readDocument(app);

	expect(paths).toMatchObject({
		"/health": { get: { responses: { 200: expect.anything() } } },
		"/auth/login": {
			post: {
				responses: {
					200: expect.anything(),
					400: { description: expect.stringContaining("VALIDATION_ERROR") },
					401: { description: expect.stringContaining("INVALID_CREDENTIALS") },
					429: {
						description: expect.stringContaining("TOO_MANY_LOGIN_ATTEMPTS"),
					},
				},
			},
		},
		"/me": {
			get: {
				responses: {
					200: expect.anything(),
					401: { description: expect.stringContaining("UNAUTHENTICATED") },
				},
			},
		},
	});
	expect(Object.keys(paths["/health"].get.responses)).toEqual(["200"]);
	// `GET /me` is open to Users with a Temporary Password and needs no Permissions.
	expect(Object.keys(paths["/me"].get.responses)).toEqual(["200", "401"]);
	expect(paths).not.toHaveProperty("/docs");
	expect(paths).not.toHaveProperty("/openapi.yaml");
});

test("only endpoints that need a Session have the cookie security scheme", async () => {
	const { app } = createTestApp(createApiDocsRouter);

	const { components, paths } = await readDocument(app);

	expect(components.securitySchemes).toMatchObject({
		session: { type: "apiKey", in: "cookie", name: "__Host-session" },
	});
	expect(paths["/me"].get.security).toEqual([{ session: [] }]);
	expect(paths["/health"].get).not.toHaveProperty("security");
	expect(paths["/auth/login"].post).not.toHaveProperty("security");
});

test("the User and the error format are components, and 500 is described once", async () => {
	const { app } = createTestApp(createApiDocsRouter);

	const { components, info, paths } = await readDocument(app);

	const user = { $ref: "#/components/schemas/User" };
	expect(Object.keys(components.schemas).sort()).toEqual(["Error", "User"]);
	for (const operation of [paths["/auth/login"].post, paths["/me"].get]) {
		expect(operation.responses[200].content["application/json"].schema).toEqual(
			user,
		);
		expect(
			JSON.stringify(operation.responses[401].content["application/json"]),
		).toContain('"#/components/schemas/Error"');
	}
	expect(info.description).toContain("INTERNAL_ERROR");
	expect(JSON.stringify(paths)).not.toContain("INTERNAL_ERROR");
});

test("the registration derives the shared errors and the required Permissions", async () => {
	const routes = createProtectedRouter();
	const docs = {
		summary: "Товар",
		description: "Змінює товар.",
		tag: "Товари",
		response: { status: 204, description: "Змінено." },
	};
	routes.put("/items/:id", ["users:read", "users:create"], () => {}, {
		body: z.object({ name: z.string().trim() }),
		docs: {
			...docs,
			params: z.object({ id: z.int() }),
			errors: { 404: { NOT_FOUND: "Немає товару." } },
		},
	});
	routes.get("/items/:id", [], () => {}, {
		docs: { ...docs, params: z.object({ id: z.int() }) },
	});

	const { paths } = await documentRoutes(routes.endpoints);

	const { get, put } = paths["/items/{id}"];
	expect(put.description).toContain("Змінює товар.");
	expect(put.description).toContain("`users:read`, `users:create`");
	expect(put.parameters).toMatchObject([
		{ in: "path", name: "id", required: true, schema: { type: "integer" } },
	]);
	expect(put.requestBody).toMatchObject({
		required: true,
		content: {
			"application/json": {
				schema: { type: "object", properties: { name: { type: "string" } } },
			},
		},
	});
	expect(readCodes(put)).toEqual({
		204: [],
		400: ["VALIDATION_ERROR"],
		401: ["UNAUTHENTICATED"],
		403: ["PASSWORD_CHANGE_REQUIRED", "FORBIDDEN"],
		404: ["NOT_FOUND"],
	});
	// Path parameters are enough for a 400, and without Permissions there is no FORBIDDEN.
	expect(readCodes(get)).toEqual({
		204: [],
		400: ["VALIDATION_ERROR"],
		401: ["UNAUTHENTICATED"],
		403: ["PASSWORD_CHANGE_REQUIRED"],
	});
});

test("an own error code is added to the shared ones of the same status", async () => {
	const routes = createPublicRouter();
	routes.post("/items", () => {}, {
		body: z.object({ name: z.string() }),
		docs: {
			summary: "Товар",
			description: "Створює товар.",
			tag: "Товари",
			response: { status: 201, description: "Створено." },
			errors: { 400: { WRONG_NAME: "Неправильна назва." } },
		},
	});

	const { paths } = await documentRoutes(routes.endpoints);

	expect(readCodes(paths["/items"].post)).toEqual({
		201: [],
		400: ["VALIDATION_ERROR", "WRONG_NAME"],
	});
});

/** Returns the error codes of an operation by status. A success has none. */
function readCodes(operation: { responses: Record<string, ResponseObject> }) {
	return Object.fromEntries(
		Object.entries(operation.responses).map(([status, { content }]) => [
			status,
			content?.["application/json"].schema.allOf?.[1]?.properties.error
				.properties.code.enum ?? [],
		]),
	);
}

interface ResponseObject {
	content?: {
		"application/json": {
			schema: {
				allOf?: {
					properties: { error: { properties: { code: { enum: string[] } } } };
				}[];
			};
		};
	};
}

test("the page shows the document and loads only its own files", async () => {
	const { app } = createTestApp(createApiDocsRouter);

	const page = await request(app).get("/docs");

	expect(page.status).toBe(200);
	expect(page.type).toBe("text/html");
	expect(page.text).toContain('url: "/openapi.yaml"');
	expect(page.text).toContain("validatorUrl: null");
	const links = [...page.text.matchAll(/(?:src|href)="([^"]*)"/g)].map(
		([, link = ""]) => link,
	);
	expect(links).toHaveLength(3);
	const types = [];
	for (const link of links) {
		expect(link).toMatch(/^\/docs\/[\w.-]+$/);
		const file = await request(app).get(link);
		expect(file.status).toBe(200);
		types.push(file.type);
	}
	expect(types.sort()).toEqual(["image/png", "text/css", "text/javascript"]);
});

test.each([
	["a file outside the list", "/docs/package.json", createApiDocsRouter],
	["the page when it is off", "/docs", undefined],
	["the document when it is off", "/openapi.yaml", undefined],
])("%s behaves like an unknown path", async (_case, path, apiDocs) => {
	const { app, startSession } = createTestApp(apiDocs);

	const withoutSession = await request(app).get(path);
	const withSession = await request(app)
		.get(path)
		.set("Cookie", await startSession());

	expect(withoutSession.status).toBe(401);
	expect(withoutSession.body.error.code).toBe("UNAUTHENTICATED");
	expect(withSession.status).toBe(404);
	expect(withSession.body.error.code).toBe("NOT_FOUND");
});
