import type { Request } from "express";
import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { ApiError } from "../../errors.ts";
import { createPublicRouter } from "../../public-router.ts";
import { checkCredentials, describeUser, userSchema } from "../users/users.ts";
import { createLoginLimiter } from "./login-limiter.ts";
import { createProtectedRouter } from "./protected-router.ts";
import {
	clearSessionCookie,
	readSessionToken,
	setSessionCookie,
} from "./session-cookie.ts";
import { createSession, deleteSession } from "./sessions.ts";

const loginSchema = z.object({
	username: z
		.string()
		.meta({ description: "Ім'я для входу, у будь-якому регістрі." }),
	password: z
		.string()
		.meta({ description: "Власний або Тимчасовий пароль Користувача." }),
});

/** The routes that work without a Session. */
export function createAuthRouter(db: Database) {
	const routes = createPublicRouter();
	const limiter = createLoginLimiter();

	function rejectIfBlocked(req: Request, username: string) {
		if (!limiter.isBlocked(username, req.ip)) {
			return;
		}
		// The username is not logged, for the same reason as an unknown one below.
		req.log.warn(
			{
				action: "auth.login",
				outcome: "failure",
				reason: "too many attempts",
			},
			"Login blocked",
		);
		throw new ApiError(
			429,
			"TOO_MANY_LOGIN_ATTEMPTS",
			"Too many failed logins. Try again later",
		);
	}

	routes.post(
		"/auth/login",
		async (req, res) => {
			const { username, password } = req.body;
			rejectIfBlocked(req, username);
			const check = await checkCredentials(db, username, password);
			// Logins sent at the same time can have reached the limit during the check.
			// Then not even a correct password may be confirmed.
			rejectIfBlocked(req, username);
			if (!check.valid) {
				limiter.recordFailure(username, req.ip);
				// An unknown username is not logged: it can be a password typed in the wrong field.
				req.log.warn(
					{
						action: "auth.login",
						outcome: "failure",
						reason: check.reason,
						target: check.user && describeUser(check.user),
					},
					"Login failed",
				);
				throw new ApiError(
					401,
					"INVALID_CREDENTIALS",
					"Wrong username or password",
				);
			}

			limiter.clear(username, req.ip);
			const { user } = check;
			setSessionCookie(res, createSession(db, user.id, readSessionToken(req)));
			req.log.info(
				{ actor: describeUser(user), action: "auth.login", outcome: "success" },
				"Login succeeded",
			);
			res.json(user);
		},
		{
			body: loginSchema,
			docs: {
				summary: "Увійти в систему",
				description:
					"Починає нову Сесію і встановлює її cookie. Якщо запит уже має cookie активної Сесії, нова Сесія замінює її.\n\nПісля 5 невдалих спроб з тим самим ім'ям і з тієї самої IP-адреси вхід блокується на 15 хвилин, навіть із правильним паролем.",
				tag: "Сесія",
				response: {
					status: 200,
					description: "Вхід виконано. Відповідь містить дані Користувача.",
					body: userSchema,
				},
				errors: {
					401: {
						INVALID_CREDENTIALS:
							"Неправильне ім'я або пароль, Тимчасовий пароль прострочений або це Деактивований Користувач.",
					},
					429: {
						TOO_MANY_LOGIN_ATTEMPTS: "Забагато невдалих спроб входу.",
					},
				},
			},
		},
	);

	return routes;
}

export function createLogoutRouter(db: Database) {
	const routes = createProtectedRouter();

	routes.post(
		"/auth/logout",
		[],
		(req, res) => {
			const { user, sessionToken } = res.locals;
			deleteSession(db, sessionToken);
			clearSessionCookie(res);
			req.log.info(
				{
					actor: describeUser(user),
					action: "auth.logout",
					outcome: "success",
				},
				"Logout succeeded",
			);
			res.status(204).end();
		},
		{
			allowTemporaryPassword: true,
			docs: {
				summary: "Вийти із системи",
				description:
					"Завершує поточну Сесію і видаляє її cookie. Інші Сесії Користувача залишаються активними.",
				tag: "Сесія",
				response: { status: 204, description: "Сесію завершено." },
			},
		},
	);

	return routes;
}
