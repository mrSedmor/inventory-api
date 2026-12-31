import express from "express";
import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { ApiError } from "../../errors.ts";
import { createProtectedRouter } from "../auth/protected-router.ts";
import {
	createUser,
	createUserSchema,
	describeUser,
	listUsers,
	PermissionNotHeldError,
	UsernameTakenError,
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
			actorId: actor.id,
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

	return routes.router;
}

/** Turns the expected failures into responses. Returns any other error unchanged. */
function toApiError(error: unknown): unknown {
	if (error instanceof PermissionNotHeldError) {
		return new ApiError(403, "FORBIDDEN", error.message);
	}
	if (error instanceof UsernameTakenError) {
		return new ApiError(409, "USERNAME_TAKEN", error.message);
	}
	return error;
}
