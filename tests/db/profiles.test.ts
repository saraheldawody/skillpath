import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, openDatabase } from "../../src/db/client.js";
import {
	createProfile,
	getProfile,
	replaceSkills,
	saveGapChoice,
	setAbout,
	setGoal,
} from "../../src/db/profiles.js";
import { gapChoices, profileSkills, profiles } from "../../src/db/schema.js";
import type { Goal, NewProfile } from "../../src/domain/profile.js";

const missingId = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";

const sam: NewProfile = {
	name: "Sam",
	yearsOfExperience: 3,
	weeklyHours: 10,
	skills: [
		{ customName: "Deno", level: 2 },
		{ skillId: 26, level: 3 },
		{ skillId: 7, level: 4 },
	],
	goal: { kind: "role", roleId: "backend-ts" },
};

let db: Db;

beforeEach(() => {
	db = openDatabase(":memory:");
});

describe("createProfile", () => {
	it("stores the profile and returns it with a new UUID", () => {
		const profile = createProfile(db, sam);

		expect(profile).toEqual({ id: expect.any(String), ...sam, gapChoices: [] });
		expect(profile.id).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
		);
	});

	it("gives each profile its own id", () => {
		expect(createProfile(db, sam).id).not.toBe(createProfile(db, sam).id);
	});

	it("stores a profile with no skills", () => {
		const { id } = createProfile(db, { ...sam, skills: [] });

		expect(getProfile(db, id)?.skills).toEqual([]);
	});

	it("stores nothing if one of the skills cannot be stored", () => {
		// The route's schema stops duplicates; this checks the transaction too.
		const twice = [
			{ skillId: 26, level: 3 },
			{ skillId: 26, level: 4 },
		];

		expect(() => createProfile(db, { ...sam, skills: twice })).toThrow();
		expect(db.select().from(profiles).all()).toEqual([]);
	});
});

describe("getProfile", () => {
	it("reads back the profile, with skills in the order they were given", () => {
		const { id } = createProfile(db, sam);

		expect(getProfile(db, id)).toEqual({ id, ...sam, gapChoices: [] });
	});

	it("returns undefined for an id that does not exist", () => {
		expect(getProfile(db, missingId)).toBeUndefined();
	});

	it("reads a project goal saved with skillIds as skills at level 3 (D18)", () => {
		const { id } = createProfile(db, sam);
		const old = { kind: "project", description: "A chat app", skillIds: [13] };
		db.run(
			sql`UPDATE profiles SET goal = ${JSON.stringify(old)} WHERE id = ${id}`,
		);

		expect(getProfile(db, id)?.goal).toEqual({
			kind: "project",
			description: "A chat app",
			skills: [{ skillId: 13, level: 3 }],
		});
	});

	it("throws if the stored goal is not a valid goal", () => {
		const { id } = createProfile(db, sam);
		db.run(sql`UPDATE profiles SET goal = '{"kind":"job"}' WHERE id = ${id}`);

		expect(() => getProfile(db, id)).toThrow(/kind/);
	});
});

describe("replaceSkills", () => {
	it("replaces the whole list and returns the profile", () => {
		const { id } = createProfile(db, sam);
		const skills = [{ skillId: 33, level: 1 }];

		expect(replaceSkills(db, id, skills)).toEqual({
			id,
			...sam,
			skills,
			gapChoices: [],
		});
		expect(getProfile(db, id)?.skills).toEqual(skills);
	});

	it("clears the list when given no skills", () => {
		const { id } = createProfile(db, sam);

		expect(replaceSkills(db, id, [])?.skills).toEqual([]);
		expect(
			db
				.select()
				.from(profileSkills)
				.where(eq(profileSkills.profileId, id))
				.all(),
		).toEqual([]);
	});

	it("leaves other profiles alone", () => {
		const first = createProfile(db, sam);
		const second = createProfile(db, sam);

		replaceSkills(db, first.id, []);

		expect(getProfile(db, second.id)?.skills).toEqual(sam.skills);
	});

	it("keeps the old list if the new one cannot be stored", () => {
		const { id } = createProfile(db, sam);
		const twice = [
			{ customName: "Bun", level: 1 },
			{ customName: "Bun", level: 2 },
		];

		expect(() => replaceSkills(db, id, twice)).toThrow();
		expect(getProfile(db, id)?.skills).toEqual(sam.skills);
	});

	it("returns undefined and writes nothing for an id that does not exist", () => {
		expect(
			replaceSkills(db, missingId, [{ skillId: 26, level: 3 }]),
		).toBeUndefined();
		expect(db.select().from(profileSkills).all()).toEqual([]);
	});
});

describe("setGoal", () => {
	it("sets the goal and returns the profile", () => {
		const { id } = createProfile(db, sam);
		const goal: Goal = { kind: "stack", skillIds: [26, 33] };

		expect(setGoal(db, id, goal)).toEqual({ id, ...sam, goal, gapChoices: [] });
		expect(getProfile(db, id)?.goal).toEqual(goal);
	});

	it("leaves other profiles alone", () => {
		const first = createProfile(db, sam);
		const second = createProfile(db, sam);

		setGoal(db, first.id, { kind: "role", roleId: "devops" });

		expect(getProfile(db, second.id)?.goal).toEqual(sam.goal);
	});

	it("returns undefined for an id that does not exist", () => {
		expect(
			setGoal(db, missingId, { kind: "role", roleId: "devops" }),
		).toBeUndefined();
	});
});

describe("setAbout (D35)", () => {
	const about = { name: "Sam B", yearsOfExperience: 4, weeklyHours: 6 };

	it("sets name, years and hours, and keeps the skills, goal and gap choices", () => {
		const { id } = createProfile(db, sam);
		saveGapChoice(db, id, { choice: "remove", skillId: 33 });

		const profile = setAbout(db, id, about);

		expect(profile).toEqual({
			id,
			...sam,
			...about,
			gapChoices: [{ choice: "remove", skillId: 33 }],
		});
		expect(getProfile(db, id)).toEqual(profile);
	});

	it("leaves other profiles alone", () => {
		const first = createProfile(db, sam);
		const second = createProfile(db, sam);

		setAbout(db, first.id, about);

		expect(getProfile(db, second.id)).toMatchObject({
			name: "Sam",
			yearsOfExperience: 3,
			weeklyHours: 10,
		});
	});

	it("keeps the old values if the table refuses the hours", () => {
		const { id } = createProfile(db, sam);

		expect(() => setAbout(db, id, { ...about, weeklyHours: 0 })).toThrow();
		expect(getProfile(db, id)).toMatchObject({ name: "Sam", weeklyHours: 10 });
	});

	it("returns undefined for an id that does not exist", () => {
		expect(setAbout(db, missingId, about)).toBeUndefined();
	});
});

describe("saveGapChoice", () => {
	it("saves a choice and returns the profile with it", () => {
		const { id } = createProfile(db, sam);
		const choice = { choice: "add", skillId: 33, targetLevel: 2 } as const;

		expect(saveGapChoice(db, id, choice)).toEqual({
			id,
			...sam,
			gapChoices: [choice],
		});
		expect(getProfile(db, id)?.gapChoices).toEqual([choice]);
	});

	it("replaces an earlier choice for the same skill and keeps its place", () => {
		const { id } = createProfile(db, sam);
		saveGapChoice(db, id, { choice: "add", skillId: 33, targetLevel: 2 });
		saveGapChoice(db, id, { choice: "remove", skillId: 26 });

		saveGapChoice(db, id, { choice: "remove", skillId: 33 });
		saveGapChoice(db, id, { choice: "add", skillId: 26, targetLevel: 5 });

		expect(getProfile(db, id)?.gapChoices).toEqual([
			{ choice: "remove", skillId: 33 },
			{ choice: "add", skillId: 26, targetLevel: 5 },
		]);
		expect(db.select().from(gapChoices).all()).toHaveLength(2);
	});

	it("leaves other profiles alone", () => {
		const first = createProfile(db, sam);
		const second = createProfile(db, sam);

		saveGapChoice(db, first.id, { choice: "remove", skillId: 26 });

		expect(getProfile(db, second.id)?.gapChoices).toEqual([]);
	});

	it("returns undefined and writes nothing for an id that does not exist", () => {
		expect(
			saveGapChoice(db, missingId, { choice: "remove", skillId: 26 }),
		).toBeUndefined();
		expect(db.select().from(gapChoices).all()).toEqual([]);
	});
});
