import type { ErrorRequestHandler, RequestHandler, Response } from "express";
import { z } from "zod";

/** The body of every error response. */
export const errorSchema = z
	.object({
		error: z.object({
			code: z.string().meta({ description: "Код помилки для програм." }),
			message: z
				.string()
				.meta({ description: "Пояснення помилки англійською мовою." }),
		}),
	})
	.meta({ id: "Error", description: "Спільний формат помилок." });

/** An expected failure that the client is told about. */
export class ApiError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

function sendError(
	res: Response,
	status: number,
	code: string,
	message: string,
) {
	res.status(status).json({ error: { code, message } });
}

export const notFoundHandler: RequestHandler = (_req, res) => {
	sendError(res, 404, "NOT_FOUND", "Resource not found");
};

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
	if (error instanceof ApiError && !res.headersSent) {
		sendError(res, error.status, error.code, error.message);
		return;
	}

	// Not passed to the logger: the errors of the body parser hold the raw body,
	// which can have a password.
	if (isBadRequestError(error) && !res.headersSent) {
		sendError(res, 400, "VALIDATION_ERROR", "Invalid request body or URL");
		return;
	}

	// The request logger writes `res.err` to the log line of this request.
	res.err = error;

	if (res.headersSent) {
		next(error);
		return;
	}
	sendError(res, 500, "INTERNAL_ERROR", "Internal server error");
};

/** Express and its body parser mark errors caused by the client with a 4xx status. */
function isBadRequestError(error: unknown): boolean {
	return (
		error instanceof Error &&
		"status" in error &&
		typeof error.status === "number" &&
		error.status >= 400 &&
		error.status < 500
	);
}
