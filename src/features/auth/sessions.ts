import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "../../db/database.ts";
import { sessions } from "../../db/schema.ts";

const TOKEN_BYTES = 32;

/** Starts a Session and returns its token, which cannot be read again. */
export function createSession(db: Database, userId: number): string {
	const token = randomBytes(TOKEN_BYTES).toString("base64url");
	const now = new Date();
	db.insert(sessions)
		.values({
			tokenHash: hashToken(token),
			userId,
			createdAt: now,
			lastActivityAt: now,
		})
		.run();
	return token;
}

export function findSession(db: Database, token: string) {
	return db
		.select({ userId: sessions.userId })
		.from(sessions)
		.where(eq(sessions.tokenHash, hashToken(token)))
		.get();
}

function hashToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}
