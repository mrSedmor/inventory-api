import { createHash } from "node:crypto";

const MAX_FAILURES = 5;
const COUNT_LIFETIME_MS = 15 * 60 * 1000;

/**
 * Counts failed logins for each pair of username and IP address, in process memory.
 * A count is dropped 15 minutes after its last failure.
 */
export function createLoginLimiter() {
	// Ordered by `lastFailureAt`, because each failure moves its entry to the end.
	const entries = new Map<
		string,
		{ failures: number; lastFailureAt: number }
	>();

	function deleteOldEntries() {
		const oldestKept = Date.now() - COUNT_LIFETIME_MS;
		for (const [key, { lastFailureAt }] of entries) {
			if (lastFailureAt > oldestKept) {
				break;
			}
			entries.delete(key);
		}
	}

	return {
		isBlocked(username: string, ip: string | undefined): boolean {
			deleteOldEntries();
			const entry = entries.get(createKey(username, ip));
			return entry !== undefined && entry.failures >= MAX_FAILURES;
		},

		recordFailure(username: string, ip: string | undefined) {
			deleteOldEntries();
			const key = createKey(username, ip);
			const failures = (entries.get(key)?.failures ?? 0) + 1;
			entries.delete(key);
			entries.set(key, { failures, lastFailureAt: Date.now() });
		},

		clear(username: string, ip: string | undefined) {
			entries.delete(createKey(username, ip));
		},
	};
}

/** A hash, because the client controls the length of the username, and it can be a mistyped password. */
function createKey(username: string, ip: string | undefined): string {
	return createHash("sha256")
		.update(JSON.stringify([username.toLowerCase(), ip]))
		.digest("base64");
}
