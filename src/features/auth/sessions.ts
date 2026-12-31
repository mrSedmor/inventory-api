import { createHash, randomBytes } from "node:crypto";
import { and, eq, lte, ne, not, type SQL, sql } from "drizzle-orm";
import type { Database } from "../../db/database.ts";
import { sessions } from "../../db/schema.ts";

const TOKEN_BYTES = 32;
export const SESSION_MAX_LIFETIME_MS = 24 * 60 * 60 * 1000;
const IDLE_LIFETIME_MS = 30 * 60 * 1000;
/** Saves a database write on most requests. */
const ACTIVITY_INTERVAL_MS = 5 * 60 * 1000;

/**
 * Starts a Session and returns its token, which cannot be read again.
 * The Session of `replacedToken`, if there is one, ends. Expired Sessions are deleted.
 */
export function createSession(
	db: Database,
	userId: number,
	replacedToken?: string,
): string {
	const token = randomBytes(TOKEN_BYTES).toString("base64url");
	const now = new Date();
	db.transaction((tx) => {
		tx.delete(sessions).where(isExpired(now)).run();
		if (replacedToken) {
			tx.delete(sessions)
				.where(eq(sessions.tokenHash, hashToken(replacedToken)))
				.run();
		}
		tx.insert(sessions)
			.values({
				tokenHash: hashToken(token),
				userId,
				createdAt: now,
				lastActivityAt: now,
			})
			.run();
	});
	return token;
}

/** Returns the Session with this token if it has not expired. */
export function findSession(db: Pick<Database, "select">, token: string) {
	return db
		.select({ userId: sessions.userId })
		.from(sessions)
		.where(
			and(eq(sessions.tokenHash, hashToken(token)), not(isExpired(new Date()))),
		)
		.get();
}

/** Records activity, unless the last record is less than 5 minutes old. */
export function recordActivity(db: Database, token: string) {
	const now = new Date();
	db.update(sessions)
		.set({ lastActivityAt: now })
		.where(
			and(
				eq(sessions.tokenHash, hashToken(token)),
				lte(
					sessions.lastActivityAt,
					new Date(now.getTime() - ACTIVITY_INTERVAL_MS),
				),
			),
		)
		.run();
}

export function deleteSession(db: Database, token: string) {
	db.delete(sessions)
		.where(eq(sessions.tokenHash, hashToken(token)))
		.run();
}

/** Ends all Sessions of the User except the one with `keptToken`. */
export function deleteOtherSessions(
	db: Pick<Database, "delete">,
	userId: number,
	keptToken: string,
) {
	db.delete(sessions)
		.where(
			and(
				eq(sessions.userId, userId),
				ne(sessions.tokenHash, hashToken(keptToken)),
			),
		)
		.run();
}

/** Ends all Sessions of the User. */
export function deleteAllSessions(
	db: Pick<Database, "delete">,
	userId: number,
) {
	db.delete(sessions).where(eq(sessions.userId, userId)).run();
}

export function deleteExpiredSessions(db: Database) {
	db.delete(sessions).where(isExpired(new Date())).run();
}

function isExpired(now: Date): SQL {
	const { createdAt, lastActivityAt } = sessions;
	const oldestLogin = new Date(now.getTime() - SESSION_MAX_LIFETIME_MS);
	const oldestActivity = new Date(now.getTime() - IDLE_LIFETIME_MS);
	return sql`(${lte(createdAt, oldestLogin)} or ${lte(lastActivityAt, oldestActivity)})`;
}

function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}
