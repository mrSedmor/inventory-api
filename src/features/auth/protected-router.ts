import { type Response, Router } from "express";
import type { z } from "zod";
import {
	describeEndpoint,
	type Endpoint,
	type RouteDocs,
} from "../../endpoint.ts";
import { ApiError } from "../../errors.ts";
import {
	createBodyHandlers,
	type RequestWithBody,
} from "../../request-body.ts";
import {
	coversPermissions,
	isKnownPermission,
	type KnownPermission,
} from "../users/permissions.ts";
import type { AuthenticatedLocals } from "./authenticate.ts";

type ProtectedHandler<Body> = (
	req: RequestWithBody<Body>,
	res: Response<unknown, AuthenticatedLocals>,
) => unknown;

interface RouteOptions<Body> {
	/** The schema of the JSON body. The handler gets the validated data in `req.body`. */
	body?: z.ZodType<Body>;
	/** Opens the route to Users who have not replaced their Temporary Password yet. */
	allowTemporaryPassword?: boolean;
	/** The description for the API documentation. */
	docs: RouteDocs;
}

/**
 * Registers a route that needs a Session and all of the listed Permissions.
 * An empty list means that a Session is enough.
 * Users with a Temporary Password are denied, unless the options allow them.
 * The checks run in this order: JSON parsing, Temporary Password, Permissions, body validation.
 */
type RegisterRoute = <Body = undefined>(
	path: string,
	permissions: readonly KnownPermission[],
	handler: ProtectedHandler<Body>,
	options: RouteOptions<Body>,
) => void;

/**
 * Creates a router whose routes must state their required Permissions and a description.
 * Mount `router` after `authenticate`, which checks the Session.
 * `endpoints` has the descriptions of the routes.
 */
export function createProtectedRouter() {
	const router = Router();
	const endpoints: Endpoint[] = [];

	function registerWith(method: "get" | "post" | "put"): RegisterRoute {
		return (path, permissions, handler, options) => {
			// Node.js runs the code without type checking, so the types are not enough.
			if (
				!Array.isArray(permissions) ||
				!permissions.every(isKnownPermission)
			) {
				throw new TypeError(
					`${method.toUpperCase()} ${path} must state its list of required Permissions`,
				);
			}

			const allowTemporaryPassword = options?.allowTemporaryPassword ?? false;
			const access = { permissions, allowTemporaryPassword };
			endpoints.push(
				describeEndpoint(
					{ method, path, body: options?.body, access },
					options?.docs,
				),
			);
			const body = createBodyHandlers(options.body);
			// `authenticate` has already set the locals.
			router[method](
				path,
				...body.parse,
				(_req, res, next) => {
					const { user } = res.locals as AuthenticatedLocals;
					if (user.mustChangePassword && !allowTemporaryPassword) {
						throw new ApiError(
							403,
							"PASSWORD_CHANGE_REQUIRED",
							"Replace the Temporary Password first",
						);
					}
					if (!coversPermissions(user.permissions, permissions)) {
						throw new ApiError(403, "FORBIDDEN", "Permission denied");
					}
					next();
				},
				...body.validate,
				(req, res) =>
					handler(req, res as Response<unknown, AuthenticatedLocals>),
			);
		};
	}

	return {
		router,
		endpoints,
		get: registerWith("get"),
		post: registerWith("post"),
		put: registerWith("put"),
	};
}
