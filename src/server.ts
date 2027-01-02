import { type AppDependencies, createApp } from "./app.ts";
import { type Config, loadConfig } from "./config.ts";
import { type Database, openDatabase } from "./db/database.ts";
import { createLogger } from "./logger.ts";

let config: Config;
try {
	config = loadConfig(process.env);
} catch (error) {
	// The logger needs a valid config, so this message goes to stderr directly.
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
}

const logger = createLogger(config.LOG_LEVEL);

let apiDocs: AppDependencies["apiDocs"];
if (config.API_DOCS) {
	try {
		// Loaded on demand, because a production installation does not have its packages.
		const module = await import("./features/api-docs/api-docs.router.ts");
		apiDocs = module.createApiDocsRouter;
	} catch (error) {
		logger.fatal(
			{ err: error },
			"Could not load the API documentation. Install the development dependencies or turn API_DOCS off",
		);
		process.exit(1);
	}
}

let db: Database;
try {
	db = openDatabase(config.DATABASE_PATH);
} catch (error) {
	logger.fatal({ err: error }, "Could not open the database");
	process.exit(1);
}

const app = createApp({
	db,
	logger,
	trustProxy: config.TRUST_PROXY,
	apiDocs,
});

const server = app.listen(config.PORT, config.HOST, (error) => {
	if (error) {
		logger.fatal({ err: error }, "Could not start the server");
		db.$client.close();
		process.exit(1);
	}
	logger.info(`Server is listening on http://${config.HOST}:${config.PORT}`);
});

function shutdown(signal: NodeJS.Signals) {
	logger.info(`${signal} received, stopping the server`);
	server.close(() => {
		db.$client.close();
		logger.info("Server stopped");
	});
}

// `once` lets a second signal end the process if a request does not finish.
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
