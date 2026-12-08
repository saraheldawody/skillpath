import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, openDatabase } from "../../src/db/client.js";
import {
	getLatestPath,
	getPath,
	isNewestPath,
	type PathPlan,
	savePath,
	saveStepOrder,
	saveStepStatuses,
} from "../../src/db/paths.js";
import { createProfile, setGoal } from "../../src/db/profiles.js";
import { pathSteps, paths } from "../../src/db/schema.js";
import type { SavedPath } from "../../src/domain/path.js";

const missingId = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";

const plan: PathPlan = {
	goal: { kind: "stack", skillIds: [13, 88] },
	weeklyHours: 10,
	path: {
		steps: [
			{ skillId: 13, fromLevel: 0, toLevel: 3, hours: 24, reason: "goal" },
			{
				skillId: 177,
				fromLevel: 0,
				toLevel: 2,
				hours: 16,
				reason: "prerequisite",
			},
			{ skillId: 88, fromLevel: 1, toLevel: 3, hours: 30, reason: "goal" },
		],
		totalHours: 70,
		weeks: 7,
	},
};

let db: Db;
let profileId: string;

beforeEach(() => {
	db = openDatabase(":memory:");
	profileId = createProfile(db, {
		name: "Sam",
		yearsOfExperience: 1,
		weeklyHours: 10,
		skills: [],
		goal: { kind: "stack", skillIds: [13, 88] },
	}).id;
});

describe("savePath", () => {
	it("saves the steps in order, numbered from 1, each one todo with no tip", () => {
		const saved = savePath(db, profileId, plan);

		expect(saved).toEqual({
			id: expect.any(String),
			version: 1,
			createdAt: expect.any(String),
			goal: plan.goal,
			weeklyHours: 10,
			totalHours: 70,
			weeks: 7,
			steps: plan.path.steps.map((step, i) => ({
				...step,
				position: i + 1,
				status: "todo",
				tip: null,
			})),
		});
		expect(Number.isNaN(Date.parse(saved?.createdAt ?? ""))).toBe(false);
	});

	it("saves AI tips and statuses, and reads them back (D22)", () => {
		const [docker, devops, kubernetes] = plan.path.steps;
		if (!docker || !devops || !kubernetes) throw new Error("plan has 3 steps");
		const tipped: PathPlan = {
			...plan,
			path: {
				steps: [
					{
						...docker,
						hours: 12,
						tip: {
							action: "shorten",
							reason: "You know Ansible",
							plannedHours: 24,
						},
					},
					{
						...devops,
						status: "skipped",
						tip: { action: "skip", reason: "Linux covers this" },
					},
					{ ...kubernetes, tip: null },
				],
				totalHours: 42,
				weeks: 5,
			},
		};

		const saved = savePath(db, profileId, tipped);

		expect(
			saved?.steps.map(({ hours, status, tip }) => ({ hours, status, tip })),
		).toEqual([
			{
				hours: 12,
				status: "todo",
				tip: {
					action: "shorten",
					reason: "You know Ansible",
					plannedHours: 24,
				},
			},
			{
				hours: 16,
				status: "skipped",
				tip: { action: "skip", reason: "Linux covers this" },
			},
			{ hours: 30, status: "todo", tip: null },
		]);
		expect(saved).toMatchObject({ totalHours: 42, weeks: 5 });
		expect(getLatestPath(db, profileId)).toEqual(saved);
		expect(
			db
				.select({
					tip: pathSteps.tip,
					tipReason: pathSteps.tipReason,
					plannedHours: pathSteps.plannedHours,
				})
				.from(pathSteps)
				.all(),
		).toEqual([
			{ tip: "shorten", tipReason: "You know Ansible", plannedHours: 24 },
			{ tip: "skip", tipReason: "Linux covers this", plannedHours: null },
			{ tip: null, tipReason: null, plannedHours: null },
		]);
	});

	it("saves nothing if a tip breaks the database's rules", () => {
		const [docker] = plan.path.steps;
		if (!docker) throw new Error("plan has steps");
		const tooShort: PathPlan = {
			...plan,
			path: {
				...plan.path,
				steps: [
					{
						...docker,
						hours: 11,
						tip: { action: "shorten", reason: "r", plannedHours: 24 },
					},
				],
			},
		};

		expect(() => savePath(db, profileId, tooShort)).toThrow();
		expect(db.select().from(paths).all()).toEqual([]);
	});

	it.each([
		{ source: "ai" as const },
		{ source: "fallback" as const, note: "AI tips not available right now" },
	])("saves the path's meta and reads it back (D24): %o", (meta) => {
		const saved = savePath(db, profileId, { ...plan, meta });

		expect(saved?.meta).toEqual(meta);
		expect(getLatestPath(db, profileId)?.meta).toEqual(meta);
	});

	it("saves a path without meta when the AI was not asked, and reads it back without one", () => {
		savePath(db, profileId, plan);

		expect(getLatestPath(db, profileId)).not.toHaveProperty("meta");
		expect(
			db
				.select({ aiSource: paths.aiSource, aiNote: paths.aiNote })
				.from(paths)
				.get(),
		).toEqual({ aiSource: null, aiNote: null });
	});

	it("saves a path with no steps", () => {
		const empty = { ...plan, path: { steps: [], totalHours: 0, weeks: 0 } };

		expect(savePath(db, profileId, empty)).toMatchObject({
			steps: [],
			totalHours: 0,
			weeks: 0,
		});
	});

	it("numbers each profile's paths 1, 2, 3, on their own (D27)", () => {
		const other = createProfile(db, {
			name: "Kim",
			yearsOfExperience: 1,
			weeklyHours: 10,
			skills: [],
			goal: { kind: "stack", skillIds: [13] },
		}).id;

		const versions = [
			savePath(db, profileId, plan)?.version,
			savePath(db, profileId, plan)?.version,
			savePath(db, other, plan)?.version,
			savePath(db, profileId, plan)?.version,
		];

		expect(versions).toEqual([1, 2, 1, 3]);
		expect(getLatestPath(db, profileId)?.version).toBe(3);
		expect(getLatestPath(db, other)?.version).toBe(1);
	});

	it("keeps the older paths", () => {
		savePath(db, profileId, plan);
		savePath(db, profileId, plan);

		expect(db.select().from(paths).all()).toHaveLength(2);
		expect(db.select().from(pathSteps).all()).toHaveLength(6);
	});

	it("returns undefined and saves nothing for a profile that does not exist", () => {
		expect(savePath(db, missingId, plan)).toBeUndefined();
		expect(db.select().from(paths).all()).toEqual([]);
	});

	it("saves nothing if a step cannot be stored", () => {
		const bad = {
			...plan,
			path: {
				...plan.path,
				steps: [
					{
						skillId: 13,
						fromLevel: 3,
						toLevel: 3,
						hours: 8,
						reason: "goal" as const,
					},
				],
			},
		};

		expect(() => savePath(db, profileId, bad)).toThrow();
		expect(db.select().from(paths).all()).toEqual([]);
	});
});

describe("getLatestPath", () => {
	it("returns the newest path, even when two were saved in the same second", () => {
		savePath(db, profileId, plan);
		const newer = savePath(db, profileId, {
			...plan,
			weeklyHours: 5,
			path: { ...plan.path, weeks: 14 },
		});

		expect(getLatestPath(db, profileId)).toEqual(newer);
	});

	it("gives the weeks from the weekly hours saved with the path", () => {
		savePath(db, profileId, { ...plan, weeklyHours: 20 });

		expect(getLatestPath(db, profileId)?.weeks).toBe(4);
	});

	it("keeps the goal the path was built for after the profile's goal changes", () => {
		savePath(db, profileId, plan);

		setGoal(db, profileId, { kind: "role", roleId: "devops" });

		expect(getLatestPath(db, profileId)?.goal).toEqual(plan.goal);
	});

	it("reads a project goal saved with skillIds as skills at level 3 (D18)", () => {
		savePath(db, profileId, plan);
		const old = { kind: "project", description: "A chat app", skillIds: [13] };
		db.run(sql`UPDATE paths SET goal = ${JSON.stringify(old)}`);

		expect(getLatestPath(db, profileId)?.goal).toEqual({
			kind: "project",
			description: "A chat app",
			skills: [{ skillId: 13, level: 3 }],
		});
	});

	it("returns undefined for a profile with no path", () => {
		expect(getLatestPath(db, profileId)).toBeUndefined();
		expect(getLatestPath(db, missingId)).toBeUndefined();
	});

	it("returns only this profile's paths", () => {
		const other = createProfile(db, {
			name: "Alex",
			yearsOfExperience: 2,
			weeklyHours: 8,
			skills: [],
			goal: { kind: "role", roleId: "devops" },
		}).id;
		savePath(db, other, plan);

		expect(getLatestPath(db, profileId)).toBeUndefined();
	});
});

describe("getPath", () => {
	it("returns the path with this id, also an older one", () => {
		const first = savePath(db, profileId, plan);
		savePath(db, profileId, plan);

		expect(getPath(db, first?.id ?? "")).toEqual(first);
	});

	it("returns undefined for an id no path has", () => {
		expect(getPath(db, missingId)).toBeUndefined();
	});
});

describe("isNewestPath (D43)", () => {
	it("is true for the profile's newest path, and false for an older one", () => {
		const first = savePath(db, profileId, plan);
		const second = savePath(db, profileId, plan);

		expect(isNewestPath(db, second?.id ?? "")).toBe(true);
		expect(isNewestPath(db, first?.id ?? "")).toBe(false);
	});

	it("does not count another profile's paths", () => {
		const ours = savePath(db, profileId, plan);
		const other = createProfile(db, {
			name: "Alex",
			yearsOfExperience: 2,
			weeklyHours: 8,
			skills: [],
			goal: { kind: "role", roleId: "devops" },
		}).id;
		savePath(db, other, plan);
		savePath(db, other, plan);

		expect(isNewestPath(db, ours?.id ?? "")).toBe(true);
	});

	it("is false for an id no path has", () => {
		expect(isNewestPath(db, missingId)).toBe(false);
	});
});

describe("saveStepStatuses (D25)", () => {
	it("stores every step's status and returns the path as stored", () => {
		const saved = savePath(db, profileId, plan);
		if (saved === undefined) throw new Error("not saved");
		const statuses = ["done", "todo", "skipped"] as const;

		const stored = saveStepStatuses(db, {
			id: saved.id,
			steps: saved.steps.map((step, i) => ({
				...step,
				status: statuses[i] ?? "todo",
			})),
		});

		expect(stored?.steps.map((s) => s.status)).toEqual(statuses);
		expect(getPath(db, saved.id)).toEqual(stored);
		expect(stored).toEqual({
			...saved,
			steps: saved.steps.map((step, i) => ({ ...step, status: statuses[i] })),
		});
	});

	it("stores no status when one of them cannot be stored", () => {
		const saved = savePath(db, profileId, plan);
		if (saved === undefined) throw new Error("not saved");
		const statuses = ["done", "finished", "todo"] as const;

		expect(() =>
			saveStepStatuses(db, {
				id: saved.id,
				steps: saved.steps.map((step, i) => ({
					...step,
					status: (statuses[i] ?? "todo") as "done",
				})),
			}),
		).toThrow();
		expect(getPath(db, saved.id)).toEqual(saved);
	});

	it("leaves other paths as they are", () => {
		const first = savePath(db, profileId, plan);
		const second = savePath(db, profileId, plan);
		if (first === undefined || second === undefined)
			throw new Error("not saved");

		saveStepStatuses(db, {
			id: first.id,
			steps: first.steps.map((step) => ({ ...step, status: "done" })),
		});

		expect(getPath(db, second.id)).toEqual(second);
	});

	it("returns undefined for a path that does not exist", () => {
		expect(saveStepStatuses(db, { id: missingId, steps: [] })).toBeUndefined();
	});
});

describe("saveStepOrder (D28)", () => {
	/** The saved path with its steps at these positions, in step order. */
	const reordered = (path: SavedPath, positions: number[]): SavedPath => ({
		...path,
		steps: path.steps.map((step, i) => ({
			...step,
			position: positions[i] ?? step.position,
		})),
	});

	it("stores every step's new position, keeps the rest, and returns the path as stored", () => {
		const saved = savePath(db, profileId, {
			...plan,
			path: {
				...plan.path,
				steps: plan.path.steps.map((step, i) =>
					i === 0 ? { ...step, status: "done" } : step,
				),
			},
		});
		if (saved === undefined) throw new Error("not saved");

		// Docker 1 -> 3, the prerequisite 2 -> 1, Kubernetes 3 -> 2.
		const stored = saveStepOrder(db, reordered(saved, [3, 1, 2]));

		expect(stored?.steps.map((s) => [s.position, s.skillId, s.status])).toEqual(
			[
				[1, 177, "todo"],
				[2, 88, "todo"],
				[3, 13, "done"],
			],
		);
		expect(getPath(db, saved.id)).toEqual(stored);
	});

	it("leaves other paths as they are", () => {
		const first = savePath(db, profileId, plan);
		const second = savePath(db, profileId, plan);
		if (first === undefined || second === undefined)
			throw new Error("not saved");

		saveStepOrder(db, reordered(first, [2, 3, 1]));

		expect(getPath(db, second.id)).toEqual(second);
	});

	it("returns undefined for a path that does not exist", () => {
		expect(saveStepOrder(db, { id: missingId, steps: [] })).toBeUndefined();
	});
});
