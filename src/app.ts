import express from "express";
import type { Logger } from "pino";
import type { Database } from "./db/database.ts";
import { errorHandler, notFoundHandler } from "./errors.ts";
import {
	createAuthRouter,
	createLogoutRouter,
} from "./features/auth/auth.router.ts";
import { authenticate } from "./features/auth/authenticate.ts";
import { deleteExpiredSessions } from "./features/auth/sessions.ts";
import { healthRouter } from "./features/health/health.router.ts";
import { createMeRouter } from "./features/users/me.router.ts";
import { createUsersRouter } from "./features/users/users.router.ts";
import { createRequestLogger } from "./logger.ts";

export interface AppDependencies {
	db: Database;
	logger: Logger;
	/** The number of trusted proxies in front of the application. By default 0. */
	trustProxy?: number;
}

/** Builds the application. Also deletes expired Sessions, because this runs at each startup. */
export function createApp({ db, logger, trustProxy = 0 }: AppDependencies) {
	deleteExpiredSessions(db);

	const app = express();
	// Decides whether `req.ip` can come from the `X-Forwarded-For` header.
	app.set("trust proxy", trustProxy);

	app.use(createRequestLogger(logger));

	app.use(healthRouter);
	app.use(createAuthRouter(db));

	// Everything below needs a Session, including unknown paths.
	// Register new routes with `createProtectedRouter`, so that they state their Permissions.
	app.use(authenticate(db));

	app.use(createLogoutRouter(db));
	app.use(createMeRouter(db));
	app.use(createUsersRouter(db));

	app.use(notFoundHandler);
	app.use(errorHandler);

	return app;
}
