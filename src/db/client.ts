import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.js";

/** The repo's drizzle/ folder; the same relative path works from src/ and dist/. */
const migrationsFolder = fileURLToPath(
	new URL("../../drizzle/", import.meta.url),
);

/**
 * Opens (or creates) the SQLite file, turns on foreign keys so deletes
 * cascade, and applies any migrations that have not run yet.
 */
export function openDatabase(file: string) {
	const sqlite = new Database(file);
	sqlite.pragma("foreign_keys = ON");
	const db = drizzle(sqlite, { schema });
	migrate(db, { migrationsFolder });
	return db;
}

export type Db = ReturnType<typeof openDatabase>;
