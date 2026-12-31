import type { RequestHandler } from "express";
import type { Database } from "../../db/database.ts";
import { ApiError } from "../../errors.ts";
import { findUserById, type User } from "../users/users.ts";
import { readSessionToken } from "./session-cookie.ts";
import { findSession, recordActivity } from "./sessions.ts";

/** What `authenticate` puts in `res.locals`. */
export interface AuthenticatedLocals extends Record<string, unknown> {
	/** The User who sent the request, read from the database for this request. */
	user: User;
	/** The token of the Session that the request belongs to. */
	sessionToken: string;
}

/** Lets a request through only with a Session, and counts it as activity. */
export function authenticate(db: Database): RequestHandler {
	return (req, res, next) => {
		const token = readSessionToken(req);
		const session = token ? findSession(db, token) : undefined;
		const user = session && findUserById(db, session.userId);
		if (!token || !user) {
			throw new ApiError(401, "UNAUTHENTICATED", "Authentication required");
		}
		recordActivity(db, token);
		res.locals.user = user;
		res.locals.sessionToken = token;
		next();
	};
}
