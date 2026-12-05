import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, openDatabase } from "./client.js";
import { pathSteps, paths, profileSkills, profiles } from "./schema.js";

let db: Db;

beforeEach(() => {
	db = openDatabase(":memory:");
});

function insertProfile(): string {
	const row = db
		.insert(profiles)
		.values({
			name: "Sam",
			yearsExperience: 3,
			weeklyHours: 10,
			goal: { kind: "role", roleId: "backend-ts" },
		})
		.returning({ id: profiles.id })
		.get();
	return row.id;
}

function insertPath(profileId: string): string {
	const row = db
		.insert(paths)
		.values({
			profileId,
			goal: { kind: "role", roleId: "backend-ts" },
			totalHours: 16,
		})
		.returning({ id: paths.id })
		.get();
	return row.id;
}

/** Runs a query that should fail and returns SQLite's own error message. */
function failure(run: () => unknown): string {
	try {
		run();
	} catch (err) {
		const cause =
			err instanceof Error && err.cause instanceof Error ? err.cause : err;
		return cause instanceof Error ? cause.message : String(cause);
	}
	throw new Error("expected the query to fail");
}

describe("database schema", () => {
	it("stores a profile with its skills and reads the goal back as an object", () => {
		const profileId = insertProfile();
		db.insert(profileSkills)
			.values([
				{ profileId, skillId: 26, level: 3 },
				{ profileId, customName: "Deno", level: 2 },
			])
			.run();

		const profile = db
			.select()
			.from(profiles)
			.where(eq(profiles.id, profileId))
			.get();
		const skills = db
			.select()
			.from(profileSkills)
			.where(eq(profileSkills.profileId, profileId))
			.orderBy(profileSkills.id)
			.all();

		expect(profile?.goal).toEqual({ kind: "role", roleId: "backend-ts" });
		expect(profile?.createdAt).toBeInstanceOf(Date);
		expect(skills.map((s) => s.skillId ?? s.customName)).toEqual([26, "Deno"]);
	});

	it("rejects a skill level outside 1 to 5", () => {
		const profileId = insertProfile();

		expect(
			failure(() =>
				db
					.insert(profileSkills)
					.values({ profileId, skillId: 26, level: 6 })
					.run(),
			),
		).toBe("CHECK constraint failed: profile_skills_level_range");
	});

	it("needs exactly one of skill_id and custom_name", () => {
		const profileId = insertProfile();
		const both = { profileId, skillId: 26, customName: "TS", level: 3 };
		const neither = { profileId, level: 3 };

		const expected =
			"CHECK constraint failed: profile_skills_id_or_custom_name";
		expect(failure(() => db.insert(profileSkills).values(both).run())).toBe(
			expected,
		);
		expect(failure(() => db.insert(profileSkills).values(neither).run())).toBe(
			expected,
		);
	});

	it("rejects the same graph skill twice in one profile", () => {
		const profileId = insertProfile();
		db.insert(profileSkills).values({ profileId, skillId: 26, level: 3 }).run();

		expect(
			failure(() =>
				db
					.insert(profileSkills)
					.values({ profileId, skillId: 26, level: 4 })
					.run(),
			),
		).toBe(
			"UNIQUE constraint failed: profile_skills.profile_id, profile_skills.skill_id",
		);
	});

	it("rejects a path step whose level does not go up", () => {
		const pathId = insertPath(insertProfile());

		expect(
			failure(() =>
				db
					.insert(pathSteps)
					.values({
						pathId,
						position: 1,
						skillId: 26,
						fromLevel: 3,
						toLevel: 3,
						hours: 8,
					})
					.run(),
			),
		).toBe("CHECK constraint failed: path_steps_level_goes_up");
	});

	it("rejects rows that point to a profile that does not exist", () => {
		expect(
			failure(() =>
				db
					.insert(profileSkills)
					.values({ profileId: "no-such-profile", skillId: 26, level: 3 })
					.run(),
			),
		).toBe("FOREIGN KEY constraint failed");
	});

	it("deletes a profile's skills, paths and steps with the profile", () => {
		const profileId = insertProfile();
		const pathId = insertPath(profileId);
		db.insert(profileSkills).values({ profileId, skillId: 26, level: 3 }).run();
		db.insert(pathSteps)
			.values({
				pathId,
				position: 1,
				skillId: 33,
				fromLevel: 0,
				toLevel: 2,
				hours: 16,
			})
			.run();

		db.delete(profiles).where(eq(profiles.id, profileId)).run();

		expect(db.select().from(profileSkills).all()).toHaveLength(0);
		expect(db.select().from(paths).all()).toHaveLength(0);
		expect(db.select().from(pathSteps).all()).toHaveLength(0);
	});
});
