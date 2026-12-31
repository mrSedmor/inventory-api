import { z } from "zod";
import type { Database } from "../../db/database.ts";
import { userPermissions, users } from "../../db/schema.ts";
import { generateTemporaryPassword, hashPassword } from "./passwords.ts";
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
