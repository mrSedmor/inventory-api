import { type DestinationStream, type Logger, pino } from "pino";
import { pinoHttp } from "pino-http";
import type { Config } from "./config.ts";

export function createLogger(
	level: Config["LOG_LEVEL"],
	destination?: DestinationStream,
): Logger {
	const options = {
		level,
		redact: [
			"req.headers.authorization",
			"req.headers.cookie",
			'res.headers["set-cookie"]',
		],
	};
	return destination ? pino(options, destination) : pino(options);
}

export function createRequestLogger(logger: Logger) {
	return pinoHttp({
		logger,
		// By default pino-http logs failed requests at the "info" level too.
		customLogLevel: (_req, res, error) =>
			error || res.statusCode >= 500 ? "error" : "info",
	});
}
