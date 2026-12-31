import { type Request, type Response, Router } from "express";
import { ApiError } from "../../errors.ts";
import {
	isKnownPermission,
	type KnownPermission,
} from "../users/permissions.ts";
import type { AuthenticatedLocals } from "./authenticate.ts";

type ProtectedHandler = (
	req: Request,
	res: Response<unknown, AuthenticatedLocals>,
) => unknown;

/**
 * Registers a route that needs a Session and all of the listed Permissions.
 * An empty list means that a Session is enough.
 */
type RegisterRoute = (
	path: string,
	permissions: readonly KnownPermission[],
	handler: ProtectedHandler,
) => void;

/**
 * Creates a router whose routes must state their required Permissions.
 * Mount `router` after `authenticate`, which checks the Session.
 */
export function createProtectedRouter() {
	const router = Router();

	function registerWith(method: "get" | "post" | "put"): RegisterRoute {
		return (path, permissions, handler) => {
			// Node.js runs the code without type checking, so the types are not enough.
			if (
				!Array.isArray(permissions) ||
				!permissions.every(isKnownPermission)
			) {
				throw new TypeError(
					`${method.toUpperCase()} ${path} must state its list of required Permissions`,
				);
			}

			router[method](
				path,
				(_req, _res, next) => {
					// The User's Permissions are not compared yet, so any requirement denies access.
					if (permissions.length > 0) {
						throw new ApiError(403, "FORBIDDEN", "Permission denied");
					}
					next();
				},
				// `authenticate` has already set the locals.
				(req, res) => handler(req, res as Parameters<ProtectedHandler>[1]),
			);
		};
	}

	return {
		router,
		get: registerWith("get"),
		post: registerWith("post"),
		put: registerWith("put"),
	};
}
