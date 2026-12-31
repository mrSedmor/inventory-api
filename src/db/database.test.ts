import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { expect, onTestFinished, test } from "vitest";
import { openDatabase } from "./database.ts";

test("opens an in-memory database with migrations applied", () => {
	const db = openDatabase(":memory:");
	onTestFinished(() => {
		db.$client.close();
	});

	const migrationsTable = db.get(
		sql`SELECT name FROM sqlite_master WHERE name = '__drizzle_migrations'`,
	);

	expect(migrationsTable).toEqual({ name: "__drizzle_migrations" });
});

test("creates the database file and its directory with foreign keys and WAL on", () => {
	const directory = mkdtempSync(join(tmpdir(), "inventory-api-"));
	const path = join(directory, "data", "inventory.db");
	const db = openDatabase(path);
	onTestFinished(() => {
		db.$client.close();
		rmSync(directory, { recursive: true });
	});

	expect(existsSync(path)).toBe(true);
	expect(db.get(sql`PRAGMA foreign_keys`)).toEqual({ foreign_keys: 1 });
	expect(db.get(sql`PRAGMA journal_mode`)).toEqual({ journal_mode: "wal" });
});
