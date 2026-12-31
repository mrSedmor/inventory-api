import { pino } from "pino";
import { runCli } from "./cli.ts";
import { loadConfig } from "./config.ts";
import { openDatabase } from "./db/database.ts";
import { createLogger } from "./logger.ts";

try {
	const config = loadConfig(process.env);
	// The log goes to stderr, so that stdout has only the output of the command.
	const logger = createLogger(
		config.LOG_LEVEL,
		pino.destination({ dest: 2, sync: true }),
	);
	const db = openDatabase(config.DATABASE_PATH);
	try {
		process.exitCode = await runCli(process.argv.slice(2), {
			db,
			logger,
			output: process.stdout,
		});
	} finally {
		db.$client.close();
	}
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
