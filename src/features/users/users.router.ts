import express from "express";
import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { ApiError } from "../../errors.ts";
import type { AuthenticatedLocals } from "../auth/authenticate.ts";
import { createProtectedRouter } from "../auth/protected-router.ts";
import {
	type Actor,
	ActorDeactivatedError,
	ActorSessionEndedError,
	createUser,
	createUserSchema,
	describeUser,
	LastAdministratorError,
	listUsers,
	OwnPasswordResetError,
	PermissionNotHeldError,
	resetPassword,
	setActive,
	type User,
	UserNotCoveredError,
	UserNotFoundError,
	UsernameTakenError,
	updatePermissions,
	updatePermissionsSchema,
} from "./users.ts";

export function createUsersRouter(db: Database) {
	const routes = createProtectedRouter();

	routes.get("/users", ["users:read"], (_req, res) => {
		res.json(listUsers(db));
	});

	routes.router.post("/users", express.json());
	routes.post("/users", ["users:create"], async (req, res) => {
		const input = createUserSchema.safeParse(req.body);
		if (!input.success) {
			throw new ApiError(400, "VALIDATION_ERROR", z.prettifyError(input.error));
		}

		const actor = res.locals.user;
		const { user, temporaryPassword } = await createUser(db, input.data, {
			actor: toActor(res.locals),
		}).catch((error) => {
			throw toApiError(error);
		});

		req.log.info(
			{
				actor: describeUser(actor),
				action: "user.create",
				target: describeUser(user),
			},
			"User created",
		);
		res.status(201).json({ user, temporaryPassword });
	});

	routes.router.put("/users/:id/permissions", express.json());
	routes.put(
		"/users/:id/permissions",
		["users:update-permissions"],
		(req, res) => {
			const input = updatePermissionsSchema.safeParse(req.body);
			if (!input.success) {
				throw new ApiError(
					400,
					"VALIDATION_ERROR",
					z.prettifyError(input.error),
				);
			}

			const actor = res.locals.user;
			let user: User;
			try {
				user = updatePermissions(db, parseUserId(req.params.id), input.data, {
					actor: toActor(res.locals),
				});
			} catch (error) {
				throw toApiError(error);
			}

			req.log.info(
				{
					actor: describeUser(actor),
					action: "user.update-permissions",
					target: describeUser(user),
				},
				"Permissions changed",
			);
			res.json(user);
		},
	);

	for (const action of ["activate", "deactivate"] as const) {
		const active = action === "activate";
		routes.post(`/users/:id/${action}`, ["users:set-active"], (req, res) => {
			const actor = res.locals.user;
			let user: User;
			try {
				user = setActive(db, parseUserId(req.params.id), active, {
					actor: toActor(res.locals),
				});
			} catch (error) {
				throw toApiError(error);
			}

			req.log.info(
				{
					actor: describeUser(actor),
					action: `user.${action}`,
					target: describeUser(user),
				},
				active ? "User activated" : "User deactivated",
			);
			res.json(user);
		});
	}

	routes.post(
		"/users/:id/reset-password",
		["users:reset-password"],
		async (req, res) => {
			const actor = res.locals.user;
			let reset: Awaited<ReturnType<typeof resetPassword>>;
			try {
				reset = await resetPassword(db, parseUserId(req.params.id), {
					actor: toActor(res.locals),
				});
			} catch (error) {
				throw toApiError(error);
			}

			const { user, temporaryPassword } = reset;
			req.log.info(
				{
					actor: describeUser(actor),
					action: "user.reset-password",
					target: describeUser(user),
				},
				"Password reset",
			);
			res.json({ temporaryPassword });
		},
	);

	return routes.router;
}

function toActor({ user, sessionToken }: AuthenticatedLocals): Actor {
	return { id: user.id, sessionToken };
}

/** Reads a User id from a path. Throws `UserNotFoundError` if no User can have it. */
function parseUserId(value: unknown): number {
	if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
		throw new UserNotFoundError();
	}
	return Number(value);
}

/** Turns the expected failures into responses. Returns any other error unchanged. */
function toApiError(error: unknown): unknown {
	if (
		error instanceof ActorDeactivatedError ||
		error instanceof ActorSessionEndedError
	) {
		return new ApiError(401, "UNAUTHENTICATED", error.message);
	}
	if (
		error instanceof OwnPasswordResetError ||
		error instanceof PermissionNotHeldError ||
		error instanceof UserNotCoveredError
	) {
		return new ApiError(403, "FORBIDDEN", error.message);
	}
	if (error instanceof UserNotFoundError) {
		return new ApiError(404, "NOT_FOUND", error.message);
	}
	if (error instanceof LastAdministratorError) {
		return new ApiError(409, "LAST_ADMINISTRATOR", error.message);
	}
	if (error instanceof UsernameTakenError) {
		return new ApiError(409, "USERNAME_TAKEN", error.message);
	}
	return error;
}
