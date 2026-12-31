import express from "express";
import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { ApiError } from "../../errors.ts";
import { createProtectedRouter } from "../auth/protected-router.ts";
import {
	ActorDeactivatedError,
	changePassword,
	changePasswordSchema,
	describeUser,
} from "./users.ts";

export function createMeRouter(db: Database) {
	const routes = createProtectedRouter();

	routes.get(
		"/me",
		[],
		(_req, res) => {
			res.json(res.locals.user);
		},
		{ allowTemporaryPassword: true },
	);

	routes.router.put("/me/password", express.json());
	routes.put(
		"/me/password",
		[],
		async (req, res) => {
			const input = changePasswordSchema.safeParse(req.body);
			if (!input.success) {
				throw new ApiError(
					400,
					"VALIDATION_ERROR",
					z.prettifyError(input.error),
				);
			}

			const { user, sessionToken } = res.locals;
			const changed = await changePassword(
				db,
				user.id,
				sessionToken,
				input.data,
			).catch((error) => {
				throw error instanceof ActorDeactivatedError
					? new ApiError(401, "UNAUTHENTICATED", error.message)
					: error;
			});
			if (!changed) {
				throw new ApiError(
					400,
					"INVALID_CURRENT_PASSWORD",
					"Wrong current password",
				);
			}

			req.log.info(
				{
					actor: describeUser(user),
					action: "user.change-password",
					target: describeUser(user),
				},
				"Password changed",
			);
			res.status(204).end();
		},
		{ allowTemporaryPassword: true },
	);

	return routes.router;
}
