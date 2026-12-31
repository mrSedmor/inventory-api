import type { CookieOptions, Request, Response } from "express";
import { SESSION_MAX_LIFETIME_MS } from "./sessions.ts";

// Browsers accept the `__Host-` prefix only with `Secure`, `Path=/` and no `Domain`.
const COOKIE_NAME = "__Host-session";
const COOKIE_ATTRIBUTES: CookieOptions = {
	httpOnly: true,
	secure: true,
	sameSite: "strict",
	path: "/",
};

export function setSessionCookie(res: Response, token: string) {
	res.cookie(COOKIE_NAME, token, {
		...COOKIE_ATTRIBUTES,
		maxAge: SESSION_MAX_LIFETIME_MS,
	});
}

export function clearSessionCookie(res: Response) {
	res.clearCookie(COOKIE_NAME, COOKIE_ATTRIBUTES);
}

export function readSessionToken(req: Request): string | undefined {
	const prefix = `${COOKIE_NAME}=`;
	return req.headers.cookie
		?.split(";")
		.map((cookie) => cookie.trim())
		.find((cookie) => cookie.startsWith(prefix))
		?.slice(prefix.length);
}
