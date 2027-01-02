import type { ServerResponse } from "node:http";
import { type Express, Router } from "express";
import { onTestFinished } from "vitest";
import { z } from "zod";
import { type AppDependencies, createApp } from "./app.ts";
import type { Endpoint } from "./endpoint.ts";
import { errorSchema } from "./errors.ts";

// Only for tests: outside them responses are not checked.

/**
 * Builds the application like `createApp`. The current test fails at its end if a response
 * differs from the description of its route. Call it inside a test.
 */
export function createCheckedApp(dependencies: AppDependencies): Express {
	let endpoints: readonly Endpoint[] = [];
	// The application passes its descriptions only to `apiDocs`. They are read from a separate
	// instance, so that the tested one gets exactly the options of the test.
	createApp({
		...dependencies,
		apiDocs: (described) => {
			endpoints = described;
			return Router();
		},
	});
	const checked = checkResponses(createApp(dependencies), endpoints);
	onTestFinished(() => {
		if (checked.differences.length > 0) {
			throw new Error(
				`Responses differ from the API documentation:\n${checked.differences.join("\n")}`,
			);
		}
	});
	return checked.app;
}

/**
 * Wraps the application and compares its responses with the descriptions of the endpoints.
 * Requests that match no endpoint are ignored. `differences` grows with each wrong response.
 */
export function checkResponses(app: Express, endpoints: readonly Endpoint[]) {
	const differences: string[] = [];
	const routes = endpoints.map((endpoint) => ({
		endpoint,
		pattern: createPathPattern(endpoint.path),
	}));

	const checkedApp = new Proxy(app, {
		apply(target, _this, [req, res, next]: Parameters<Express>) {
			// Read now, because Express can change `req.url`.
			const { method } = req;
			const [path = ""] = req.url.split("?");
			const route = routes.find(
				({ endpoint, pattern }) =>
					endpoint.method.toUpperCase() === method && pattern.test(path),
			);
			if (route) {
				interceptBody(res, (body) => {
					const difference = compare(route.endpoint, res.statusCode, body);
					if (difference) {
						differences.push(
							`${method} ${path} returned ${res.statusCode}: ${difference}`,
						);
					}
				});
			}
			return target(req, res, next);
		},
	});
	return { app: checkedApp, differences };
}

/** Matches the same paths as Express: in any letter case and with a slash at the end. */
function createPathPattern(path: string): RegExp {
	const pattern = path
		.split("/")
		.map((part) => (part.startsWith(":") ? "[^/]+" : escapePattern(part)))
		.join("/");
	return new RegExp(`^${pattern}/?$`, "i");
}

function escapePattern(text: string): string {
	return text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
}

/** Calls `check` with the whole body just before the response ends, so before the client has it. */
function interceptBody(res: ServerResponse, check: (body: string) => void) {
	const chunks: Buffer[] = [];
	function record(chunk: unknown, encoding: unknown) {
		if (typeof chunk === "string") {
			chunks.push(
				Buffer.from(
					chunk,
					typeof encoding === "string"
						? (encoding as BufferEncoding)
						: undefined,
				),
			);
		} else if (chunk instanceof Uint8Array) {
			chunks.push(Buffer.from(chunk));
		}
	}

	const { write, end } = res;
	res.write = function (this: ServerResponse, ...args: unknown[]) {
		record(args[0], args[1]);
		return Reflect.apply(write, this, args);
	} as typeof write;
	res.end = function (this: ServerResponse, ...args: unknown[]) {
		record(args[0], args[1]);
		check(Buffer.concat(chunks).toString("utf8"));
		return Reflect.apply(end, this, args);
	} as typeof end;
}

/** Returns what differs from the description, or `undefined`. */
function compare(
	{ response, errors }: Endpoint,
	status: number,
	body: string,
): string | undefined {
	if (status === response.status) {
		if (response.body) {
			return compareBody(response.body, body);
		}
		return body === "" ? undefined : "the body is not documented";
	}

	// Every endpoint can return it, so the descriptions do not repeat it.
	const codes = status === 500 ? ["INTERNAL_ERROR"] : [];
	codes.push(...Object.keys(errors[status] ?? {}));
	if (codes.length === 0) {
		return "the status is not documented";
	}
	const difference = compareBody(errorSchema, body);
	if (difference) {
		return difference;
	}
	const { code } = errorSchema.parse(JSON.parse(body)).error;
	return codes.includes(code)
		? undefined
		: `the error code "${code}" is not documented`;
}

function compareBody(schema: z.ZodType, body: string): string | undefined {
	let value: unknown;
	try {
		value = JSON.parse(body);
	} catch {
		return "the body is not JSON";
	}
	// Zod objects accept extra fields, but the JSON Schema of a response does not,
	// at any depth. The document shows the same JSON Schema.
	const strictSchema = z.fromJSONSchema(z.toJSONSchema(schema));
	const { error } = strictSchema.safeParse(value);
	return error && z.prettifyError(error);
}
