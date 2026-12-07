import {
	cpSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterAll, describe, expect, it } from "vitest";

const migrationsFolder = fileURLToPath(
	new URL("../../drizzle/", import.meta.url),
);
const temp = mkdtempSync(join(tmpdir(), "skillpath-migrations-"));

afterAll(() => {
	rmSync(temp, { recursive: true, force: true });
});

/** A copy of drizzle/ that stops after the migration with this tag. */
function migrationsUpTo(tag: string): string {
	const folder = join(temp, tag);
	cpSync(migrationsFolder, folder, { recursive: true });
	const journalFile = join(folder, "meta", "_journal.json");
	const journal: { entries: { tag: string }[] } = JSON.parse(
		readFileSync(journalFile, "utf8"),
	);
	const last = journal.entries.findIndex((entry) => entry.tag === tag);
	if (last === -1) throw new Error(`no migration ${tag}`);
	writeFileSync(
		journalFile,
		JSON.stringify({ ...journal, entries: journal.entries.slice(0, last + 1) }),
	);
	return folder;
}

const count = (sqlite: Database.Database, table: string): number =>
	(sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number })
		.n;

describe("migrations", () => {
	// SQLite cannot add a check to a table, so drizzle-kit rebuilds it, and
	// dropping `paths` inside the migration's transaction cascades to its steps
	// (PRAGMA foreign_keys=OFF does nothing there). See 0004_path_ai_meta.sql.
	it("keep every path and step, and number the paths, when a database with data is upgraded from 0002", () => {
		const sqlite = new Database(":memory:");
		sqlite.pragma("foreign_keys = ON");
		const db = drizzle(sqlite);
		migrate(db, { migrationsFolder: migrationsUpTo("0002_path_status") });
		sqlite.exec(`
			INSERT INTO profiles (id, name, years_experience, weekly_hours, goal)
				VALUES ('p1', 'Sam', 1, 10, '{"kind":"role","roleId":"backend-ts"}'),
					('p2', 'Kim', 1, 10, '{"kind":"role","roleId":"devops"}');
			INSERT INTO paths (id, profile_id, goal, weekly_hours, total_hours)
				VALUES ('a1', 'p1', '{"kind":"role","roleId":"backend-ts"}', 10, 40),
					('b1', 'p2', '{"kind":"role","roleId":"devops"}', 10, 0),
					('a2', 'p1', '{"kind":"role","roleId":"backend-ts"}', 10, 0);
			INSERT INTO path_steps (path_id, position, skill_id, from_level, to_level, hours, reason, status)
				VALUES ('a1', 1, 13, 0, 3, 24, 'goal', 'done'), ('a1', 2, 88, 1, 3, 16, 'prerequisite', 'todo');
		`);

		migrate(db, { migrationsFolder });

		expect(count(sqlite, "paths")).toBe(3);
		// Each profile's paths are numbered in the order they were made (D27).
		expect(
			sqlite.prepare("SELECT id, version FROM paths ORDER BY id").all(),
		).toEqual([
			{ id: "a1", version: 1 },
			{ id: "a2", version: 2 },
			{ id: "b1", version: 1 },
		]);
		expect(
			sqlite
				.prepare(
					"SELECT position, hours, status, tip, planned_hours FROM path_steps ORDER BY position",
				)
				.all(),
		).toEqual([
			{
				position: 1,
				hours: 24,
				status: "done",
				tip: null,
				planned_hours: null,
			},
			{
				position: 2,
				hours: 16,
				status: "todo",
				tip: null,
				planned_hours: null,
			},
		]);
		expect(
			sqlite.prepare("SELECT DISTINCT ai_source, ai_note FROM paths").all(),
		).toEqual([{ ai_source: null, ai_note: null }]);
		sqlite.exec("DELETE FROM profiles");
		expect(count(sqlite, "path_steps")).toBe(0);
	});
});
