import { type Response, Router } from "express";
import type { z } from "zod";
import { createBodyHandlers, type RequestWithBody } from "./request-body.ts";

interface RouteOptions<Body> {
	/** The schema of the JSON body. The handler gets the validated data in `req.body`. */
	body?: z.ZodType<Body>;
}

/** Registers a route that works without a Session. */
type RegisterRoute = <Body = undefined>(
	path: string,
	handler: (req: RequestWithBody<Body>, res: Response) => unknown,
	options?: RouteOptions<Body>,
) => void;

/**
 * Creates a router for routes without a Session and without Permissions.
 * Mount `router` before `authenticate`.
 */
export function createPublicRouter() {
	const router = Router();

	function registerWith(method: "get" | "post"): RegisterRoute {
		return (path, handler, options) => {
			const body = createBodyHandlers(options?.body);
			router[method](path, ...body.parse, ...body.validate, (req, res) =>
				handler(req, res),
			);
		};
	}

	return {
		router,
		get: registerWith("get"),
		post: registerWith("post"),
	};
}
