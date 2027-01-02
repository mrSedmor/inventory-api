import express, { type Router } from "express";
import type { Logger } from "pino";
import type { Database } from "./db/database.ts";
import type { Endpoint } from "./endpoint.ts";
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
	/** Creates the routes of the API documentation. Without it, they do not exist. */
	apiDocs?: (endpoints: readonly Endpoint[]) => Router;
}

/** Builds the application. Also deletes expired Sessions, because this runs at each startup. */
export function createApp({
	db,
	logger,
	trustProxy = 0,
	apiDocs,
}: AppDependencies) {
	deleteExpiredSessions(db);

	const app = express();
	// Decides whether `req.ip` can come from the `X-Forwarded-For` header.
	app.set("trust proxy", trustProxy);

	app.use(createRequestLogger(logger));

	const publicRoutes = [healthRouter, createAuthRouter(db)];
	// Register new routes with `createProtectedRouter`, so that they state their
	// Permissions and a description.
	const protectedRoutes = [
		createLogoutRouter(db),
		createMeRouter(db),
		createUsersRouter(db),
	];

	for (const { router } of publicRoutes) {
		app.use(router);
	}
	if (apiDocs) {
		const routes = [...publicRoutes, ...protectedRoutes];
		app.use(apiDocs(routes.flatMap(({ endpoints }) => endpoints)));
	}

	// Everything below needs a Session, including unknown paths.
	app.use(authenticate(db));

	for (const { router } of protectedRoutes) {
		app.use(router);
	}

	app.use(notFoundHandler);
	app.use(errorHandler);

	return app;
}
