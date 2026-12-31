import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import Sqlite from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

const migrationsFolder = join(import.meta.dirname, "../../drizzle");

export type Database = ReturnType<typeof openDatabase>;

/** Opens the SQLite database at `path` (or ":memory:") and applies pending migrations. */
export function openDatabase(path: string) {
	if (path !== ":memory:") {
		mkdirSync(dirname(path), { recursive: true });
	}

	const client = new Sqlite(path);
	try {
		client.pragma("journal_mode = WAL");

		// Migrations that rebuild a table drop the old one. With foreign keys on,
		// that would cascade into child rows, so they are enabled only afterwards.
		client.pragma("foreign_keys = OFF");
		const db = drizzle(client);
		migrate(db, { migrationsFolder });
		client.pragma("foreign_keys = ON");

		return db;
	} catch (error) {
		client.close();
		throw error;
	}
}
