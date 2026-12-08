import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, openDatabase } from "../../src/db/client.js";
import { type PathPlan, savePath } from "../../src/db/paths.js";
import { createProfile } from "../../src/db/profiles.js";
import { profiles, taskProgress } from "../../src/db/schema.js";
import {
	getDoneTaskIds,
	getDoneTaskIdsForPath,
	saveTaskChange,
} from "../../src/db/tasks.js";
import type { SavedPath } from "../../src/domain/path.js";

const missingId = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";

const plan: PathPlan = {
	goal: { kind: "stack", skillIds: [13] },
	weeklyHours: 10,
	path: {
		steps: [
			{ skillId: 13, fromLevel: 0, toLevel: 3, hours: 24, reason: "goal" },
		],
		totalHours: 24,
		weeks: 3,
	},
};

let db: Db;

beforeEach(() => {
	db = openDatabase(":memory:");
});

const newProfile = () =>
	createProfile(db, {
		name: "Sam",
		yearsOfExperience: 2,
		weeklyHours: 10,
		skills: [],
		goal: { kind: "stack", skillIds: [13] },
	}).id;

/** A profile with a saved one-step path (Docker 0 -> 3). */
function withPath(): { profileId: string; path: SavedPath } {
	const profileId = newProfile();
	const path = savePath(db, profileId, plan);
	if (path === undefined) throw new Error("no path");
	return { profileId, path };
}

const check = (
	profileId: string,
	path: SavedPath,
	taskId: string,
	done = true,
) => saveTaskChange(db, { profileId, taskId, done }, path);

describe("saveTaskChange and getDoneTaskIds (D37)", () => {
	it("saves a task as done and as not done again", () => {
		const { profileId, path } = withPath();

		check(profileId, path, "docker-write-dockerfile");
		check(profileId, path, "docker-run-official-image");
		expect(getDoneTaskIds(db, profileId)).toEqual(
			new Set(["docker-write-dockerfile", "docker-run-official-image"]),
		);

		check(profileId, path, "docker-write-dockerfile", false);
		expect(getDoneTaskIds(db, profileId)).toEqual(
			new Set(["docker-run-official-image"]),
		);
	});

	it("changes nothing when a task is set to what it already is", () => {
		const { profileId, path } = withPath();

		check(profileId, path, "docker-write-dockerfile");
		check(profileId, path, "docker-write-dockerfile");
		check(profileId, path, "docker-run-official-image", false);

		expect(db.select().from(taskProgress).all()).toHaveLength(1);
	});

	it("saves the step statuses with the task, and returns the path as stored", () => {
		const { profileId, path } = withPath();
		const done: SavedPath = {
			...path,
			steps: path.steps.map((s) => ({ ...s, status: "done" })),
		};

		const saved = check(profileId, done, "docker-write-dockerfile");

		expect(saved?.steps.map((s) => s.status)).toEqual(["done"]);
	});

	it("saves neither the task nor the statuses when one cannot be stored", () => {
		const { profileId, path } = withPath();
		const bad = {
			...path,
			steps: path.steps.map((s) => ({ ...s, status: "finished" as "done" })),
		};

		expect(() => check(profileId, bad, "docker-write-dockerfile")).toThrow();
		expect(getDoneTaskIds(db, profileId)).toEqual(new Set());
	});

	it("keeps each profile's tasks apart", () => {
		const sam = withPath();
		const kim = withPath();

		check(sam.profileId, sam.path, "docker-write-dockerfile");

		expect(getDoneTaskIds(db, kim.profileId)).toEqual(new Set());
		expect(getDoneTaskIdsForPath(db, kim.path.id)).toEqual(new Set());
		expect(getDoneTaskIdsForPath(db, sam.path.id)).toEqual(
			new Set(["docker-write-dockerfile"]),
		);
	});

	it("finds the tasks of a path's profile from any of its paths, and none for a missing path", () => {
		const { profileId, path } = withPath();
		const newer = savePath(db, profileId, plan);
		check(profileId, path, "docker-write-dockerfile");

		expect(getDoneTaskIdsForPath(db, newer?.id ?? "")).toEqual(
			new Set(["docker-write-dockerfile"]),
		);
		expect(getDoneTaskIdsForPath(db, missingId)).toEqual(new Set());
	});
});

describe("the task_progress table (D37)", () => {
	const insert = (row: Partial<typeof taskProgress.$inferInsert>) => () =>
		db
			.insert(taskProgress)
			.values({
				profileId: newProfile(),
				taskId: "docker-write-dockerfile",
				...row,
			})
			.run();

	it("stores a done task with the time it was done", () => {
		const profileId = newProfile();
		insert({ profileId })();

		const [row] = db.select().from(taskProgress).all();

		expect(row?.completedAt).toBeInstanceOf(Date);
	});

	it("fills in completed_at when an insert leaves it out, and refuses null", () => {
		// Raw SQL: Drizzle writes the default itself, so only this reaches the table's own.
		const profileId = newProfile();
		db.run(
			sql`INSERT INTO task_progress (profile_id, task_id) VALUES (${profileId}, 'docker-a')`,
		);

		expect(db.select().from(taskProgress).get()?.completedAt).toBeInstanceOf(
			Date,
		);
		expect(() =>
			db.run(
				sql`INSERT INTO task_progress (profile_id, task_id, completed_at) VALUES (${profileId}, 'docker-b', NULL)`,
			),
		).toThrow();
	});

	it("refuses the same task twice for one profile, and allows it for two", () => {
		const profileId = newProfile();
		insert({ profileId })();

		expect(insert({ profileId })).toThrow();
		expect(insert({})).not.toThrow();
	});

	it.each<[string, Partial<typeof taskProgress.$inferInsert>]>([
		["an empty task id", { taskId: "" }],
		["a profile that does not exist", { profileId: missingId }],
	])("refuses %s", (_, row) => {
		expect(insert(row)).toThrow();
	});

	it("deletes a profile's tasks with the profile", () => {
		const profileId = newProfile();
		insert({ profileId })();

		db.delete(profiles).where(eq(profiles.id, profileId)).run();

		expect(db.select().from(taskProgress).all()).toEqual([]);
	});
});
