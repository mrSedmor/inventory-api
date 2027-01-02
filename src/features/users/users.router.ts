import { z } from "zod";
import type { Database } from "../../db/database.ts";
import type { RouteDocs } from "../../endpoint.ts";
import { ApiError } from "../../errors.ts";
import type { AuthenticatedLocals } from "../auth/authenticate.ts";
import { createProtectedRouter } from "../auth/protected-router.ts";
import {
	type Actor,
	ActorDeactivatedError,
	ActorSessionEndedError,
	createUser,
	createUserSchema,
	describeUser,
	LastAdministratorError,
	listUsers,
	OwnPasswordResetError,
	PermissionNotHeldError,
	resetPassword,
	setActive,
	temporaryPasswordSchema,
	type User,
	UserNotCoveredError,
	UserNotFoundError,
	UsernameTakenError,
	updatePermissions,
	updatePermissionsSchema,
	userSchema,
} from "./users.ts";

const TAG = "Користувачі";

const userIdParams = z.object({
	id: z.int().positive().meta({ description: "Ідентифікатор Користувача." }),
});

const MUST_COVER_USER =
	"Ви маєте покривати цього Користувача: мати всі права, які надають його Дозволи.";
const USER_NOT_FOUND = { NOT_FOUND: "Немає Користувача з таким `id`." };
const USER_NOT_COVERED = {
	FORBIDDEN: "Ви не покриваєте цього Користувача.",
};

const SET_ACTIVE_DOCS: Record<"activate" | "deactivate", RouteDocs> = {
	activate: {
		summary: "Активувати Користувача",
		description: `Знову дозволяє Деактивованому Користувачу входити з наявним паролем. Попередні Сесії не відновлюються. Якщо Користувач уже активний, нічого не змінюється.\n\n${MUST_COVER_USER}`,
		tag: TAG,
		params: userIdParams,
		response: {
			status: 200,
			description: "Користувач активний.",
			body: userSchema,
		},
		errors: { 403: USER_NOT_COVERED, 404: USER_NOT_FOUND },
	},
	deactivate: {
		summary: "Деактивувати Користувача",
		description: `Одразу завершує всі Сесії Користувача і блокує його вхід. Якщо це вже Деактивований Користувач, нічого не змінюється.\n\n${MUST_COVER_USER}`,
		tag: TAG,
		params: userIdParams,
		response: {
			status: 200,
			description: "Користувач деактивований.",
			body: userSchema,
		},
		errors: {
			403: USER_NOT_COVERED,
			404: USER_NOT_FOUND,
			409: {
				LAST_ADMINISTRATOR:
					"Останнього активного Адміністратора не можна деактивувати.",
			},
		},
	},
};

export function createUsersRouter(db: Database) {
	const routes = createProtectedRouter();

	routes.get(
		"/users",
		["users:read"],
		(_req, res) => {
			res.json(listUsers(db));
		},
		{
			docs: {
				summary: "Отримати список Користувачів",
				description:
					"Повертає всіх Користувачів у порядку їхнього створення, разом із Деактивованими Користувачами.",
				tag: TAG,
				response: {
					status: 200,
					description: "Список Користувачів.",
					body: z.array(userSchema),
				},
			},
		},
	);

	routes.post(
		"/users",
		["users:create"],
		async (req, res) => {
			const actor = res.locals.user;
			const { user, temporaryPassword } = await createUser(db, req.body, {
				actor: toActor(res.locals),
			}).catch((error) => {
				throw toApiError(error);
			});

			req.log.info(
				{
					actor: describeUser(actor),
					action: "user.create",
					target: describeUser(user),
				},
				"User created",
			);
			res.status(201).json({ user, temporaryPassword });
		},
		{
			body: createUserSchema,
			docs: {
				summary: "Створити Користувача",
				description:
					"Створює Користувача і генерує для нього Тимчасовий пароль.\n\nНадати можна лише ті Дозволи, які ви маєте самі. Щоб надати `users:*`, потрібен `users:*` або `*`: усіх окремих Дозволів `users` недостатньо.",
				tag: TAG,
				response: {
					status: 201,
					description:
						"Користувача створено. Відповідь містить його дані і Тимчасовий пароль.",
					body: z.object({
						user: userSchema,
						temporaryPassword: temporaryPasswordSchema,
					}),
				},
				errors: {
					403: { FORBIDDEN: "Ви надаєте Дозвіл, якого не маєте самі." },
					409: { USERNAME_TAKEN: "Користувач із таким `username` уже існує." },
				},
			},
		},
	);

	routes.put(
		"/users/:id/permissions",
		["users:update-permissions"],
		(req, res) => {
			const actor = res.locals.user;
			let user: User;
			try {
				user = updatePermissions(db, parseUserId(req.params.id), req.body, {
					actor: toActor(res.locals),
				});
			} catch (error) {
				throw toApiError(error);
			}

			req.log.info(
				{
					actor: describeUser(actor),
					action: "user.update-permissions",
					target: describeUser(user),
				},
				"Permissions changed",
			);
			res.json(user);
		},
		{
			body: updatePermissionsSchema,
			docs: {
				summary: "Змінити Дозволи Користувача",
				description:
					"Замінює весь набір Дозволів Користувача. Зміна діє з його наступного запиту.\n\nВаші Дозволи мають покривати і поточний, і новий набір. Це стосується й власних Дозволів, тому власний набір можна лише зменшити.",
				tag: TAG,
				params: userIdParams,
				response: {
					status: 200,
					description: "Дозволи змінено. Відповідь містить дані Користувача.",
					body: userSchema,
				},
				errors: {
					403: {
						FORBIDDEN: "Ваші Дозволи не покривають поточний чи новий набір.",
					},
					404: USER_NOT_FOUND,
					409: {
						LAST_ADMINISTRATOR:
							"Останній активний Адміністратор має зберегти Дозвіл `*`.",
					},
				},
			},
		},
	);

	for (const action of ["activate", "deactivate"] as const) {
		const active = action === "activate";
		routes.post(
			`/users/:id/${action}`,
			["users:set-active"],
			(req, res) => {
				const actor = res.locals.user;
				let user: User;
				try {
					user = setActive(db, parseUserId(req.params.id), active, {
						actor: toActor(res.locals),
					});
				} catch (error) {
					throw toApiError(error);
				}

				req.log.info(
					{
						actor: describeUser(actor),
						action: `user.${action}`,
						target: describeUser(user),
					},
					active ? "User activated" : "User deactivated",
				);
				res.json(user);
			},
			{ docs: SET_ACTIVE_DOCS[action] },
		);
	}

	routes.post(
		"/users/:id/reset-password",
		["users:reset-password"],
		async (req, res) => {
			const actor = res.locals.user;
			let reset: Awaited<ReturnType<typeof resetPassword>>;
			try {
				reset = await resetPassword(db, parseUserId(req.params.id), {
					actor: toActor(res.locals),
				});
			} catch (error) {
				throw toApiError(error);
			}

			const { user, temporaryPassword } = reset;
			req.log.info(
				{
					actor: describeUser(actor),
					action: "user.reset-password",
					target: describeUser(user),
				},
				"Password reset",
			);
			res.json({ temporaryPassword });
		},
		{
			docs: {
				summary: "Скинути пароль Користувача",
				description: `Генерує новий Тимчасовий пароль і завершує всі Сесії Користувача. Старий пароль перестає діяти. Деактивований Користувач залишається деактивованим.\n\n${MUST_COVER_USER} Власний пароль так скинути не можна: для цього є \`PUT /me/password\`.`,
				tag: TAG,
				params: userIdParams,
				response: {
					status: 200,
					description: "Пароль скинуто. Відповідь містить Тимчасовий пароль.",
					body: z.object({ temporaryPassword: temporaryPasswordSchema }),
				},
				errors: {
					403: {
						FORBIDDEN:
							"Ви не покриваєте цього Користувача або скидаєте власний пароль.",
					},
					404: USER_NOT_FOUND,
				},
			},
		},
	);

	return routes;
}

function toActor({ user, sessionToken }: AuthenticatedLocals): Actor {
	return { id: user.id, sessionToken };
}

/** Reads a User id from a path. Throws `UserNotFoundError` if no User can have it. */
function parseUserId(value: unknown): number {
	if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
		throw new UserNotFoundError();
	}
	return Number(value);
}

/** Turns the expected failures into responses. Returns any other error unchanged. */
function toApiError(error: unknown): unknown {
	if (
		error instanceof ActorDeactivatedError ||
		error instanceof ActorSessionEndedError
	) {
		return new ApiError(401, "UNAUTHENTICATED", error.message);
	}
	if (
		error instanceof OwnPasswordResetError ||
		error instanceof PermissionNotHeldError ||
		error instanceof UserNotCoveredError
	) {
		return new ApiError(403, "FORBIDDEN", error.message);
	}
	if (error instanceof UserNotFoundError) {
		return new ApiError(404, "NOT_FOUND", error.message);
	}
	if (error instanceof LastAdministratorError) {
		return new ApiError(409, "LAST_ADMINISTRATOR", error.message);
	}
	if (error instanceof UsernameTakenError) {
		return new ApiError(409, "USERNAME_TAKEN", error.message);
	}
	return error;
}
