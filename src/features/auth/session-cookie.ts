import type { Request, Response } from "express";

// Browsers accept the `__Host-` prefix only with `Secure`, `Path=/` and no `Domain`.
const COOKIE_NAME = "__Host-session";
const COOKIE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function setSessionCookie(res: Response, token: string) {
	res.cookie(COOKIE_NAME, token, {
		httpOnly: true,
		secure: true,
		sameSite: "strict",
		path: "/",
		maxAge: COOKIE_MAX_AGE_MS,
	});
}

export function readSessionToken(req: Request): string | undefined {
	const prefix = `${COOKIE_NAME}=`;
	return req.headers.cookie
		?.split(";")
		.map((cookie) => cookie.trim())
		.find((cookie) => cookie.startsWith(prefix))
		?.slice(prefix.length);
}
