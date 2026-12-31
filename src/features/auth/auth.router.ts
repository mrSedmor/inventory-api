import express, { Router } from "express";
import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { ApiError } from "../../errors.ts";
import { checkCredentials, type User } from "../users/users.ts";
import { createProtectedRouter } from "./protected-router.ts";
import {
	clearSessionCookie,
	readSessionToken,
	setSessionCookie,
} from "./session-cookie.ts";
import { createSession, deleteSession } from "./sessions.ts";

const loginSchema = z.object({
	username: z.string(),
	password: z.string(),
});

/** The routes that work without a Session. */
export function createAuthRouter(db: Database) {
	const router = Router();

	router.post("/auth/login", express.json(), async (req, res) => {
		const input = loginSchema.safeParse(req.body);
		if (!input.success) {
			throw new ApiError(400, "VALIDATION_ERROR", z.prettifyError(input.error));
		}

		const { username, password } = input.data;
		const check = await checkCredentials(db, username, password);
		if (!check.valid) {
			// An unknown username is not logged: it can be a password typed in the wrong field.
			req.log.warn(
				{
					action: "auth.login",
					outcome: "failure",
					reason: check.reason,
					target: check.user && describeUser(check.user),
				},
				"Login failed",
			);
			throw new ApiError(
				401,
				"INVALID_CREDENTIALS",
				"Wrong username or password",
			);
		}

		const { user } = check;
		setSessionCookie(res, createSession(db, user.id, readSessionToken(req)));
		req.log.info(
			{ actor: describeUser(user), action: "auth.login", outcome: "success" },
			"Login succeeded",
		);
		res.json(user);
	});

	return router;
}

export function createLogoutRouter(db: Database) {
	const routes = createProtectedRouter();

	routes.post("/auth/logout", [], (req, res) => {
		const { user, sessionToken } = res.locals;
		deleteSession(db, sessionToken);
		clearSessionCookie(res);
		req.log.info(
			{ actor: describeUser(user), action: "auth.logout", outcome: "success" },
			"Logout succeeded",
		);
		res.status(204).end();
	});

	return routes.router;
}

/** The part of a User that goes to the log. */
function describeUser({ id, username }: User) {
	return { id, username };
}
