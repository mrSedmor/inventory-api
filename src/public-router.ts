import { type Response, Router } from "express";
import type { z } from "zod";
import { describeEndpoint, type Endpoint, type RouteDocs } from "./endpoint.ts";
import { createBodyHandlers, type RequestWithBody } from "./request-body.ts";

interface RouteOptions<Body> {
	/** The schema of the JSON body. The handler gets the validated data in `req.body`. */
	body?: z.ZodType<Body>;
	/** The description for the API documentation. */
	docs?: RouteDocs;
}

/** Registers a route that works without a Session. */
type RegisterRoute = <Body = undefined>(
	path: string,
	handler: (req: RequestWithBody<Body>, res: Response) => unknown,
	options?: RouteOptions<Body>,
) => void;

/**
 * Creates a router for routes without a Session and without Permissions.
 * Mount `router` before `authenticate`. `endpoints` has the routes with a description.
 */
export function createPublicRouter() {
	const router = Router();
	const endpoints: Endpoint[] = [];

	function registerWith(method: "get" | "post"): RegisterRoute {
		return (path, handler, options) => {
			const body = createBodyHandlers(options?.body);
			router[method](path, ...body.parse, ...body.validate, (req, res) =>
				handler(req, res),
			);
			if (options?.docs) {
				endpoints.push(
					describeEndpoint({ method, path, body: options.body }, options.docs),
				);
			}
		};
	}

	return {
		router,
		endpoints,
		get: registerWith("get"),
		post: registerWith("post"),
	};
}
