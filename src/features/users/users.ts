import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { userPermissions, users } from "../../db/schema.ts";
import {
	generateTemporaryPassword,
	hashPassword,
	verifyPassword,
} from "./passwords.ts";
import { permissionSchema } from "./permissions.ts";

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

/**
 * Stores a new User and returns their Temporary Password, which cannot be read again.
 * Throws `UsernameTakenError` if the username exists.
 */
export async function createUser(
	db: Database,
	{ username, name, permissions }: CreateUserInput,
) {
	const temporaryPassword = generateTemporaryPassword();
	const passwordHash = await hashPassword(temporaryPassword);
	const createdAt = new Date();
	const temporaryPasswordExpiresAt = new Date(
		createdAt.getTime() + TEMPORARY_PASSWORD_LIFETIME_MS,
	);

	const user = db.transaction((tx) => {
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
			.returning({ id: users.id, username: users.username })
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
		return created;
	});

	return { user, temporaryPassword };
}

export function findUserById(db: Database, id: number): User | undefined {
	const row = db
		.select({
			id: users.id,
			username: users.username,
			name: users.name,
			active: users.active,
			temporaryPasswordExpiresAt: users.temporaryPasswordExpiresAt,
		})
		.from(users)
		.where(eq(users.id, id))
		.get();
	if (!row) {
		return undefined;
	}

	const permissions = db
		.select({ permission: userPermissions.permission })
		.from(userPermissions)
		.where(eq(userPermissions.userId, id))
		.orderBy(userPermissions.permission)
		.all()
		.map(({ permission }) => permission);
	const { temporaryPasswordExpiresAt, ...user } = row;
	return {
		...user,
		permissions,
		mustChangePassword: temporaryPasswordExpiresAt !== null,
	};
}

export type CredentialsCheck =
	| { valid: true; user: User }
	| {
			valid: false;
			/** For the log only: the client must not learn which one it was. */
			reason: "unknown username" | "wrong password";
			user?: User;
	  };

export async function checkCredentials(
	db: Database,
	username: string,
	password: string,
): Promise<CredentialsCheck> {
	const stored = db
		.select({ id: users.id, passwordHash: users.passwordHash })
		.from(users)
		.where(eq(users.username, username.toLowerCase()))
		.get();
	const user = stored && findUserById(db, stored.id);
	if (!user) {
		// Takes as long as a real check, so that the time does not reveal the reason.
		await hashPassword(password);
		return { valid: false, reason: "unknown username" };
	}
	if (!(await verifyPassword(password, stored.passwordHash))) {
		return { valid: false, reason: "wrong password", user };
	}
	return { valid: true, user };
}
