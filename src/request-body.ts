import express, { type Request, type RequestHandler } from "express";
import { z } from "zod";
import { ApiError } from "./errors.ts";

/** A request whose `body` has the validated data. Without a body schema it is `undefined`. */
export type RequestWithBody<Body> = Request<Request["params"], unknown, Body>;

/**
 * Returns the handlers that parse the JSON body and validate it with the schema.
 * They are separate, because a protected route checks the Permissions between them.
 * Without a schema both lists are empty.
 */
export function createBodyHandlers(schema: z.ZodType | undefined): {
	parse: RequestHandler[];
	validate: RequestHandler[];
} {
	if (!schema) {
		return { parse: [], validate: [] };
	}
	return {
		parse: [express.json()],
		validate: [
			(req, _res, next) => {
				const input = schema.safeParse(req.body);
				if (!input.success) {
					throw new ApiError(
						400,
						"VALIDATION_ERROR",
						z.prettifyError(input.error),
					);
				}
				req.body = input.data;
				next();
			},
		],
	};
}
