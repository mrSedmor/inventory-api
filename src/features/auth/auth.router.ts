import express, { type Request, Router } from "express";
import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { ApiError } from "../../errors.ts";
import { checkCredentials, describeUser } from "../users/users.ts";
import { createLoginLimiter } from "./login-limiter.ts";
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
	const limiter = createLoginLimiter();

	function rejectIfBlocked(req: Request, username: string) {
		if (!limiter.isBlocked(username, req.ip)) {
			return;
		}
		// The username is not logged, for the same reason as an unknown one below.
		req.log.warn(
			{
				action: "auth.login",
				outcome: "failure",
				reason: "too many attempts",
			},
			"Login blocked",
		);
		throw new ApiError(
			429,
			"TOO_MANY_LOGIN_ATTEMPTS",
			"Too many failed logins. Try again later",
		);
	}

	router.post("/auth/login", express.json(), async (req, res) => {
		const input = loginSchema.safeParse(req.body);
		if (!input.success) {
			throw new ApiError(400, "VALIDATION_ERROR", z.prettifyError(input.error));
		}

		const { username, password } = input.data;
		rejectIfBlocked(req, username);
		const check = await checkCredentials(db, username, password);
		// Logins sent at the same time can have reached the limit during the check.
		// Then not even a correct password may be confirmed.
		rejectIfBlocked(req, username);
		if (!check.valid) {
			limiter.recordFailure(username, req.ip);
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

		limiter.clear(username, req.ip);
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

	routes.post(
		"/auth/logout",
		[],
		(req, res) => {
			const { user, sessionToken } = res.locals;
			deleteSession(db, sessionToken);
			clearSessionCookie(res);
			req.log.info(
				{
					actor: describeUser(user),
					action: "auth.logout",
					outcome: "success",
				},
				"Logout succeeded",
			);
			res.status(204).end();
		},
		{ allowTemporaryPassword: true },
	);

	return routes.router;
}
