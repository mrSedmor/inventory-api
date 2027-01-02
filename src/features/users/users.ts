import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { userPermissions, users } from "../../db/schema.ts";
import {
	deleteAllSessions,
	deleteOtherSessions,
	findSession,
} from "../auth/sessions.ts";
import {
	generateTemporaryPassword,
	hashPassword,
	verifyPassword,
} from "./passwords.ts";
import { coversPermissions, permissionSchema } from "./permissions.ts";

const TEMPORARY_PASSWORD_LIFETIME_MS = 24 * 60 * 60 * 1000;

const NEW_PASSWORD_MIN_LENGTH = 12;
const NEW_PASSWORD_MAX_LENGTH = 128;

const permissionListSchema = z
	.array(permissionSchema)
	.transform((permissions) => [...new Set(permissions)])
	.meta({
		description:
			"Повний набір Дозволів. Може бути порожнім, повтори відкидаються.",
	});

export const createUserSchema = z.object({
	username: z
		.string()
		.regex(
			/^[a-zA-Z0-9._-]{3,32}$/,
			"Username must have 3 to 32 characters: Latin letters, digits, '.', '_' or '-'",
		)
		.toLowerCase()
		.meta({
			description:
				"Унікальне ім'я для входу: від 3 до 32 латинських літер, цифр і знаків `.`, `_`, `-`. Зберігається малими літерами.",
		}),
	name: z.string().trim().min(1, "Name must not be empty").meta({
		description:
			"Ім'я Користувача для показу. Пробіли на початку і в кінці відкидаються, після цього воно не може бути порожнім.",
	}),
	permissions: permissionListSchema,
});

export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updatePermissionsSchema = z.object({
	permissions: permissionListSchema,
});

export type UpdatePermissionsInput = z.infer<typeof updatePermissionsSchema>;

export const changePasswordSchema = z
	.object({
		currentPassword: z.string().meta({
			description: "Поточний пароль, власний або Тимчасовий.",
		}),
		newPassword: z
			.string()
			.refine(
				(password) => {
					// Counts characters, not UTF-16 units: `length` of an emoji is 2.
					const { length } = [...password];
					return (
						length >= NEW_PASSWORD_MIN_LENGTH &&
						length <= NEW_PASSWORD_MAX_LENGTH
					);
				},
				{
					error: `New password must have ${NEW_PASSWORD_MIN_LENGTH} to ${NEW_PASSWORD_MAX_LENGTH} characters`,
				},
			)
			// The JSON Schema does not get the rules of `refine` by itself.
			.meta({
				minLength: NEW_PASSWORD_MIN_LENGTH,
				maxLength: NEW_PASSWORD_MAX_LENGTH,
				description: "Новий пароль. Має відрізнятися від поточного.",
			}),
	})
	.refine(
		({ currentPassword, newPassword }) => newPassword !== currentPassword,
		{
			path: ["newPassword"],
			error: "New password must differ from the current one",
		},
	);

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/** A User as the API returns it. It never has a password hash. */
export const userSchema = z
	.object({
		id: z.int().meta({ description: "Ідентифікатор Користувача." }),
		username: z
			.string()
			.meta({ description: "Ім'я для входу, малими літерами." }),
		name: z.string().meta({ description: "Ім'я Користувача для показу." }),
		active: z
			.boolean()
			.meta({ description: "`false`, якщо це Деактивований Користувач." }),
		permissions: z
			.array(z.string())
			.meta({ description: "Дозволи Користувача." }),
		mustChangePassword: z.boolean().meta({
			description:
				"`true`, якщо Користувач ще не замінив Тимчасовий пароль на власний.",
		}),
	})
	.meta({ id: "User", description: "Користувач." });

export type User = z.infer<typeof userSchema>;

/** The Temporary Password in a response. */
export const temporaryPasswordSchema = z.string().meta({
	description:
		"Тимчасовий пароль. Його показують лише один раз, і він діє 24 години.",
});

/** The User who does an action, and the Session that their request belongs to. */
export interface Actor {
	id: number;
	sessionToken: string;
}

export class UsernameTakenError extends Error {
	constructor(username: string) {
		super(`Username "${username}" is already taken`);
	}
}

export class PermissionNotHeldError extends Error {
	constructor() {
		super("You can grant only Permissions that you hold");
	}
}

export class UserNotCoveredError extends Error {
	constructor() {
		super("This User has Permissions that you do not hold");
	}
}

export class OwnPasswordResetError extends Error {
	constructor() {
		super("You cannot reset your own password. Change it instead");
	}
}

/** The User who sent the request was deactivated after it was authenticated. */
export class ActorDeactivatedError extends Error {
	constructor() {
		super("Authentication required");
	}
}

/** The Session of the request ended after the request was authenticated. */
export class ActorSessionEndedError extends Error {
	constructor() {
		super("Authentication required");
	}
}

export class LastAdministratorError extends Error {
	constructor(consequence: string) {
		super(`The last active Administrator ${consequence}`);
	}
}

export class UserNotFoundError extends Error {
	constructor() {
		super("User not found");
	}
}

/**
 * Stores a new User and returns their Temporary Password, which cannot be read again.
 * Throws `UsernameTakenError` if the username exists, `PermissionNotHeldError` if the actor
 * does not hold all the Permissions, and the errors of `readActorPermissions`.
 * Without an actor, as in the CLI, any Permissions can be granted.
 */
export async function createUser(
	db: Database,
	{ username, name, permissions }: CreateUserInput,
	{ actor }: { actor?: Actor } = {},
) {
	const temporaryPassword = generateTemporaryPassword();
	const passwordHash = await hashPassword(temporaryPassword);
	const createdAt = new Date();
	const temporaryPasswordExpiresAt = new Date(
		createdAt.getTime() + TEMPORARY_PASSWORD_LIFETIME_MS,
	);

	const user = db.transaction((tx) => {
		// Read here, because the actor's Permissions can have changed during the hashing.
		if (
			actor &&
			!coversPermissions(readActorPermissions(tx, actor), permissions)
		) {
			throw new PermissionNotHeldError();
		}

		const created = tx
			.insert(users)
			.values({
				username,
				name,
				passwordHash,
				temporaryPasswordExpiresAt,
				createdAt,
			})
			.onConflictDoNothing({ target: users.username })
			.returning(userColumns)
			.get();
		// The declared type of `get()` misses that a conflict returns no row.
		if (!created) {
			throw new UsernameTakenError(username);
		}

		insertPermissions(tx, created.id, permissions);
		return toUser(created, permissions.toSorted());
	});

	return { user, temporaryPassword };
}

/**
 * Replaces all Permissions of the User with `userId` and returns the User.
 * Throws `UserNotFoundError` if there is no such User, `UserNotCoveredError` if the actor does
 * not cover them, `PermissionNotHeldError` if the actor does not hold all the new Permissions,
 * `LastAdministratorError` if no active Administrator would be left, and the errors of
 * `readActorPermissions`.
 */
export function updatePermissions(
	db: Database,
	userId: number,
	{ permissions }: UpdatePermissionsInput,
	{ actor }: { actor: Actor },
): User {
	return db.transaction((tx) => {
		// Read here, because the actor's Permissions can have changed since the request started.
		const actorPermissions = readActorPermissions(tx, actor);
		const user = findUserById(tx, userId);
		if (!user) {
			throw new UserNotFoundError();
		}
		if (!coversPermissions(actorPermissions, user.permissions)) {
			throw new UserNotCoveredError();
		}
		if (!coversPermissions(actorPermissions, permissions)) {
			throw new PermissionNotHeldError();
		}
		if (!permissions.includes("*") && isLastAdministrator(tx, user)) {
			throw new LastAdministratorError("must keep the Permission *");
		}

		tx.delete(userPermissions).where(eq(userPermissions.userId, userId)).run();
		insertPermissions(tx, userId, permissions);
		return { ...user, permissions: permissions.toSorted() };
	});
}

/**
 * Activates or deactivates the User with `userId` and returns the User.
 * Deactivation ends all their Sessions. Throws `UserNotFoundError` if there is no such User,
 * `UserNotCoveredError` if the actor does not cover them, `LastAdministratorError` if no active
 * Administrator would be left, and the errors of `readActorPermissions`.
 */
export function setActive(
	db: Database,
	userId: number,
	active: boolean,
	{ actor }: { actor: Actor },
): User {
	return db.transaction((tx) => {
		const actorPermissions = readActorPermissions(tx, actor);
		const user = findUserById(tx, userId);
		if (!user) {
			throw new UserNotFoundError();
		}
		if (!coversPermissions(actorPermissions, user.permissions)) {
			throw new UserNotCoveredError();
		}
		if (!active && isLastAdministrator(tx, user)) {
			throw new LastAdministratorError("cannot be deactivated");
		}

		tx.update(users).set({ active }).where(eq(users.id, userId)).run();
		if (!active) {
			deleteAllSessions(tx, userId);
		}
		return { ...user, active };
	});
}

/**
 * Gives the User with `userId` a new Temporary Password, which cannot be read again, and ends
 * all their Sessions. A Deactivated User stays deactivated.
 * Throws `UserNotFoundError` if there is no such User, `OwnPasswordResetError` if the actor is
 * the same User, `UserNotCoveredError` if the actor does not cover them, and the errors of
 * `readActorPermissions`. Without an actor, as in the CLI, the password of any User can be reset.
 */
export async function resetPassword(
	db: Database,
	userId: number,
	{ actor }: { actor?: Actor } = {},
) {
	if (actor?.id === userId) {
		throw new OwnPasswordResetError();
	}
	const temporaryPassword = generateTemporaryPassword();
	const passwordHash = await hashPassword(temporaryPassword);
	const temporaryPasswordExpiresAt = new Date(
		Date.now() + TEMPORARY_PASSWORD_LIFETIME_MS,
	);

	const user = db.transaction((tx) => {
		// Read here, because the actor's Permissions can have changed during the hashing.
		const actorPermissions = actor && readActorPermissions(tx, actor);
		const found = findUserById(tx, userId);
		if (!found) {
			throw new UserNotFoundError();
		}
		if (
			actorPermissions &&
			!coversPermissions(actorPermissions, found.permissions)
		) {
			throw new UserNotCoveredError();
		}

		tx.update(users)
			.set({ passwordHash, temporaryPasswordExpiresAt })
			.where(eq(users.id, userId))
			.run();
		deleteAllSessions(tx, userId);
		return { ...found, mustChangePassword: true };
	});

	return { user, temporaryPassword };
}

/** Checks that the User is an active Administrator and that there is no other one. */
function isLastAdministrator(
	db: Pick<Database, "select">,
	{ id, active, permissions }: User,
): boolean {
	if (!active || !permissions.includes("*")) {
		return false;
	}
	const other = db
		.select({ id: users.id })
		.from(users)
		.innerJoin(userPermissions, eq(userPermissions.userId, users.id))
		.where(
			and(
				eq(userPermissions.permission, "*"),
				eq(users.active, true),
				ne(users.id, id),
			),
		)
		.get();
	return other === undefined;
}

function insertPermissions(
	db: Pick<Database, "insert">,
	userId: number,
	permissions: string[],
) {
	if (permissions.length > 0) {
		db.insert(userPermissions)
			.values(permissions.map((permission) => ({ userId, permission })))
			.run();
	}
}

/** The columns that a `User` is built from. */
const userColumns = {
	id: users.id,
	username: users.username,
	name: users.name,
	active: users.active,
	temporaryPasswordExpiresAt: users.temporaryPasswordExpiresAt,
};

export function findUserById(
	db: Pick<Database, "select">,
	id: number,
): User | undefined {
	const row = db.select(userColumns).from(users).where(eq(users.id, id)).get();
	if (!row) {
		return undefined;
	}

	return toUser(row, readPermissions(db, id));
}

/** Finds a User by username, in any letter case. */
export function findUserByUsername(
	db: Pick<Database, "select">,
	username: string,
): User | undefined {
	const row = db
		.select(userColumns)
		.from(users)
		.where(eq(users.username, username.toLowerCase()))
		.get();
	return row && toUser(row, readPermissions(db, row.id));
}

function readPermissions(
	db: Pick<Database, "select">,
	userId: number,
): string[] {
	return db
		.select({ permission: userPermissions.permission })
		.from(userPermissions)
		.where(eq(userPermissions.userId, userId))
		.orderBy(userPermissions.permission)
		.all()
		.map(({ permission }) => permission);
}

/**
 * Reads the current Permissions of the User who does an action. Call it in the transaction of
 * the write. Throws `ActorDeactivatedError` if they were deactivated after the request was
 * authenticated, and `ActorSessionEndedError` if the Session of the request has ended since.
 */
function readActorPermissions(
	db: Pick<Database, "select">,
	{ id, sessionToken }: Actor,
): string[] {
	const user = findUserById(db, id);
	if (!user?.active) {
		throw new ActorDeactivatedError();
	}
	// A new Session of the same User does not count: they can have logged in again after a reset.
	if (!findSession(db, sessionToken)) {
		throw new ActorSessionEndedError();
	}
	return user.permissions;
}

/** Returns all Users in the order of their creation. */
export function listUsers(db: Database): User[] {
	const permissionsByUser = new Map<number, string[]>();
	for (const { userId, permission } of db
		.select()
		.from(userPermissions)
		.orderBy(userPermissions.permission)
		.all()) {
		const permissions = permissionsByUser.get(userId) ?? [];
		permissions.push(permission);
		permissionsByUser.set(userId, permissions);
	}

	return db
		.select(userColumns)
		.from(users)
		.orderBy(users.id)
		.all()
		.map((row) => toUser(row, permissionsByUser.get(row.id) ?? []));
}

function toUser(
	{
		temporaryPasswordExpiresAt,
		...user
	}: Pick<typeof users.$inferSelect, keyof typeof userColumns>,
	permissions: string[],
): User {
	return {
		...user,
		permissions,
		mustChangePassword: temporaryPasswordExpiresAt !== null,
	};
}

/** The part of a User that goes to the log. */
export function describeUser({ id, username }: User) {
	return { id, username };
}

export type CredentialsCheck =
	| { valid: true; user: User }
	| {
			valid: false;
			/** For the log only: the client must not learn which one it was. */
			reason:
				| "unknown username"
				| "wrong password"
				| "Deactivated User"
				| "expired Temporary Password";
			user?: User;
	  };

export async function checkCredentials(
	db: Database,
	username: string,
	password: string,
): Promise<CredentialsCheck> {
	function readStored() {
		return db
			.select({
				id: users.id,
				passwordHash: users.passwordHash,
				temporaryPasswordExpiresAt: users.temporaryPasswordExpiresAt,
			})
			.from(users)
			.where(eq(users.username, username.toLowerCase()))
			.get();
	}

	const checked = readStored();
	if (!checked) {
		// Takes as long as a real check, so that the time does not reveal the reason.
		await hashPassword(password);
		return { valid: false, reason: "unknown username" };
	}
	const matches = await verifyPassword(password, checked.passwordHash);

	// Read again, because the password can have changed during the check.
	const stored = readStored();
	const user = findUserById(db, checked.id);
	if (!stored || !user) {
		// Users are never deleted.
		throw new Error(`User ${checked.id} no longer exists`);
	}
	if (!matches || stored.passwordHash !== checked.passwordHash) {
		return { valid: false, reason: "wrong password", user };
	}
	if (!user.active) {
		return { valid: false, reason: "Deactivated User", user };
	}
	const { temporaryPasswordExpiresAt } = stored;
	if (temporaryPasswordExpiresAt && temporaryPasswordExpiresAt <= new Date()) {
		return { valid: false, reason: "expired Temporary Password", user };
	}
	return { valid: true, user };
}

/**
 * Replaces the User's password and ends all their Sessions except the one with `sessionToken`.
 * Returns `false` and changes nothing if the current password is wrong.
 * Throws `ActorDeactivatedError` if the User is deactivated.
 */
export async function changePassword(
	db: Database,
	userId: number,
	sessionToken: string,
	{ currentPassword, newPassword }: ChangePasswordInput,
): Promise<boolean> {
	const stored = db
		.select({ passwordHash: users.passwordHash })
		.from(users)
		.where(eq(users.id, userId))
		.get();
	if (
		!stored ||
		!(await verifyPassword(currentPassword, stored.passwordHash))
	) {
		return false;
	}
	const passwordHash = await hashPassword(newPassword);

	return db.transaction((tx) => {
		// The User can have been deactivated during the hashing.
		if (!findUserById(tx, userId)?.active) {
			throw new ActorDeactivatedError();
		}
		// The password can have changed during the hashing. Then the checked one is not current.
		const { changes } = tx
			.update(users)
			.set({ passwordHash, temporaryPasswordExpiresAt: null })
			.where(
				and(eq(users.id, userId), eq(users.passwordHash, stored.passwordHash)),
			)
			.run();
		if (changes === 0) {
			return false;
		}
		deleteOtherSessions(tx, userId, sessionToken);
		return true;
	});
}
