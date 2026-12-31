import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { userPermissions, users } from "../../db/schema.ts";
import { deleteOtherSessions } from "../auth/sessions.ts";
import {
	generateTemporaryPassword,
	hashPassword,
	verifyPassword,
} from "./passwords.ts";
import { coversPermissions, permissionSchema } from "./permissions.ts";

const TEMPORARY_PASSWORD_LIFETIME_MS = 24 * 60 * 60 * 1000;

export const createUserSchema = z.object({
	username: z
		.string()
		.regex(
			/^[a-zA-Z0-9._-]{3,32}$/,
			"Username must have 3 to 32 characters: Latin letters, digits, '.', '_' or '-'",
		)
		.toLowerCase(),
	name: z.string().trim().min(1, "Name must not be empty"),
	permissions: z
		.array(permissionSchema)
		.transform((permissions) => [...new Set(permissions)]),
});

export type CreateUserInput = z.infer<typeof createUserSchema>;

export const changePasswordSchema = z
	.object({
		currentPassword: z.string(),
		newPassword: z.string().refine(
			(password) => {
				// Counts characters, not UTF-16 units: `length` of an emoji is 2.
				const { length } = [...password];
				return length >= 12 && length <= 128;
			},
			{ error: "New password must have 12 to 128 characters" },
		),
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
export interface User {
	id: number;
	username: string;
	name: string;
	active: boolean;
	permissions: string[];
	mustChangePassword: boolean;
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

/**
 * Stores a new User and returns their Temporary Password, which cannot be read again.
 * Throws `UsernameTakenError` if the username exists, and `PermissionNotHeldError` if the
 * User with `actorId` does not hold all the Permissions. Without `actorId`, as in the CLI,
 * any Permissions can be granted.
 */
export async function createUser(
	db: Database,
	{ username, name, permissions }: CreateUserInput,
	{ actorId }: { actorId?: number } = {},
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
			actorId !== undefined &&
			!coversPermissions(readPermissions(tx, actorId), permissions)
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

		if (permissions.length > 0) {
			tx.insert(userPermissions)
				.values(
					permissions.map((permission) => ({ userId: created.id, permission })),
				)
				.run();
		}
		return toUser(created, permissions.toSorted());
	});

	return { user, temporaryPassword };
}

/** The columns that a `User` is built from. */
const userColumns = {
	id: users.id,
	username: users.username,
	name: users.name,
	active: users.active,
	temporaryPasswordExpiresAt: users.temporaryPasswordExpiresAt,
};

export function findUserById(db: Database, id: number): User | undefined {
	const row = db.select(userColumns).from(users).where(eq(users.id, id)).get();
	if (!row) {
		return undefined;
	}

	return toUser(row, readPermissions(db, id));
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
	const { temporaryPasswordExpiresAt } = stored;
	if (temporaryPasswordExpiresAt && temporaryPasswordExpiresAt <= new Date()) {
		return { valid: false, reason: "expired Temporary Password", user };
	}
	return { valid: true, user };
}

/**
 * Replaces the User's password and ends all their Sessions except the one with `sessionToken`.
 * Returns `false` and changes nothing if the current password is wrong.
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
