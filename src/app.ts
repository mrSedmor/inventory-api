import express from "express";
import type { Logger } from "pino";
import type { Database } from "./db/database.ts";
import { errorHandler, notFoundHandler } from "./errors.ts";
import { healthRouter } from "./features/health/health.router.ts";
import { createRequestLogger } from "./logger.ts";

export interface AppDependencies {
	/** Not read yet: the first feature that stores data will use it. */
	db: Database;
	logger: Logger;
}

export function createApp({ logger }: AppDependencies) {
	const app = express();

	app.use(createRequestLogger(logger));

	app.use(healthRouter);

	app.use(notFoundHandler);
	app.use(errorHandler);

	return app;
}
