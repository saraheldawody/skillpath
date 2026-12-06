import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, openDatabase } from "../../src/db/client.js";
import { getLatestPath, type PathPlan, savePath } from "../../src/db/paths.js";
import { createProfile, setGoal } from "../../src/db/profiles.js";
import { pathSteps, paths } from "../../src/db/schema.js";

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
	it("saves the steps in order, numbered from 1, each one todo", () => {
		const saved = savePath(db, profileId, plan);

		expect(saved).toEqual({
			id: expect.any(String),
			createdAt: expect.any(String),
			goal: plan.goal,
			weeklyHours: 10,
			totalHours: 70,
			weeks: 7,
			steps: plan.path.steps.map((step, i) => ({
				...step,
				position: i + 1,
				status: "todo",
			})),
		});
		expect(Number.isNaN(Date.parse(saved?.createdAt ?? ""))).toBe(false);
	});

	it("saves a path with no steps", () => {
		const empty = { ...plan, path: { steps: [], totalHours: 0, weeks: 0 } };

		expect(savePath(db, profileId, empty)).toMatchObject({
			steps: [],
			totalHours: 0,
			weeks: 0,
		});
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
