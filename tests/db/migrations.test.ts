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

	// 0008 rebuilds path_steps to allow "in-progress" (D40). Nothing points at
	// path_steps, so dropping the old table deletes nothing, unlike paths.
	it("keep every step, tip and task, and allow in-progress, when upgraded from 0007 (D40)", () => {
		const sqlite = new Database(":memory:");
		sqlite.pragma("foreign_keys = ON");
		const db = drizzle(sqlite);
		migrate(db, { migrationsFolder: migrationsUpTo("0007_task_progress") });
		sqlite.exec(`
			INSERT INTO profiles (id, name, years_experience, weekly_hours, goal)
				VALUES ('p1', 'Sam', 1, 10, '{"kind":"stack","skillIds":[13]}');
			INSERT INTO paths (id, profile_id, goal, weekly_hours, total_hours, ai_source)
				VALUES ('a1', 'p1', '{"kind":"stack","skillIds":[13]}', 10, 28, 'ai');
			INSERT INTO path_steps (path_id, position, skill_id, from_level, to_level, hours, reason, status, tip, tip_reason, planned_hours)
				VALUES ('a1', 1, 233, 0, 2, 10, 'prerequisite', 'skipped', 'skip', 'You use it daily', NULL),
					('a1', 2, 177, 0, 2, 12, 'prerequisite', 'done', NULL, NULL, NULL),
					('a1', 3, 13, 0, 3, 16, 'goal', 'todo', 'shorten', 'You know Linux', 24);
			INSERT INTO task_progress (profile_id, task_id) VALUES ('p1', 'docker-write-dockerfile');
		`);
		const steps = () =>
			sqlite.prepare("SELECT * FROM path_steps ORDER BY position").all();
		const before = steps();
		const setStatus = (status: string) => () =>
			sqlite
				.prepare("UPDATE path_steps SET status = ? WHERE position = 3")
				.run(status);
		expect(setStatus("in-progress")).toThrow(
			"CHECK constraint failed: path_steps_status_values",
		);

		migrate(db, { migrationsFolder });

		expect(steps()).toEqual(before);
		expect(count(sqlite, "task_progress")).toBe(1);
		setStatus("in-progress")();
		expect(
			sqlite.prepare("SELECT status FROM path_steps WHERE position = 3").get(),
		).toEqual({ status: "in-progress" });
		expect(setStatus("started")).toThrow(
			"CHECK constraint failed: path_steps_status_values",
		);
		// The other checks and the unique position still hold on the new table.
		expect(() =>
			sqlite.exec("UPDATE path_steps SET hours = 0 WHERE position = 2"),
		).toThrow("CHECK constraint failed: path_steps_hours_positive");
		expect(() =>
			sqlite.exec("UPDATE path_steps SET position = 1 WHERE position = 2"),
		).toThrow("UNIQUE constraint failed");
		sqlite.exec("DELETE FROM paths");
		expect(count(sqlite, "path_steps")).toBe(0);
	});
});
