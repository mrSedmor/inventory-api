// Run `npm run db:generate` after a change.
import {
	integer,
	primaryKey,
	sqliteTable,
	text,
} from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
	id: integer().primaryKey(),
	/** Always in lower case, so that it is unique in any letter case. */
	username: text().notNull().unique(),
	name: text().notNull(),
	passwordHash: text("password_hash").notNull(),
	/** Empty when the User has chosen their own password. */
	temporaryPasswordExpiresAt: integer("temporary_password_expires_at", {
		mode: "timestamp_ms",
	}),
	active: integer({ mode: "boolean" }).notNull().default(true),
	createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
});

export const userPermissions = sqliteTable(
	"user_permissions",
	{
		userId: integer("user_id")
			.notNull()
			.references(() => users.id),
		permission: text().notNull(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.permission] })],
);

export const sessions = sqliteTable("sessions", {
	/** SHA-256 of the Session token. The token itself is never stored. */
	tokenHash: text("token_hash").primaryKey(),
	userId: integer("user_id")
		.notNull()
		.references(() => users.id),
	createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
	lastActivityAt: integer("last_activity_at", {
		mode: "timestamp_ms",
	}).notNull(),
});
