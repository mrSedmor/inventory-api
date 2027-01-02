import type { Database } from "../../db/database.ts";
import { ApiError } from "../../errors.ts";
import { createProtectedRouter } from "../auth/protected-router.ts";
import {
	ActorDeactivatedError,
	changePassword,
	changePasswordSchema,
	describeUser,
	userSchema,
} from "./users.ts";

export function createMeRouter(db: Database) {
	const routes = createProtectedRouter();

	routes.get(
		"/me",
		[],
		(_req, res) => {
			res.json(res.locals.user);
		},
		{
			allowTemporaryPassword: true,
			docs: {
				summary: "Отримати власні дані",
				description: "Повертає дані Користувача, якому належить Сесія.",
				tag: "Поточний Користувач",
				response: {
					status: 200,
					description: "Дані Користувача.",
					body: userSchema,
				},
			},
		},
	);

	routes.put(
		"/me/password",
		[],
		async (req, res) => {
			const { user, sessionToken } = res.locals;
			const changed = await changePassword(
				db,
				user.id,
				sessionToken,
				req.body,
			).catch((error) => {
				throw error instanceof ActorDeactivatedError
					? new ApiError(401, "UNAUTHENTICATED", error.message)
					: error;
			});
			if (!changed) {
				throw new ApiError(
					400,
					"INVALID_CURRENT_PASSWORD",
					"Wrong current password",
				);
			}

			req.log.info(
				{
					actor: describeUser(user),
					action: "user.change-password",
					target: describeUser(user),
				},
				"Password changed",
			);
			res.status(204).end();
		},
		{
			body: changePasswordSchema,
			allowTemporaryPassword: true,
			docs: {
				summary: "Змінити власний пароль",
				description:
					"Замінює поточний пароль, власний або Тимчасовий, на новий. Завершує всі інші Сесії Користувача, а поточна залишається активною.",
				tag: "Поточний Користувач",
				response: { status: 204, description: "Пароль змінено." },
				errors: {
					400: {
						INVALID_CURRENT_PASSWORD: "Поточний пароль неправильний.",
					},
				},
			},
		},
	);

	return routes;
}
