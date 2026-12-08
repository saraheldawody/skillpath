import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, openDatabase } from "../../src/db/client.js";
import {
	gapChoices,
	pathSteps,
	paths,
	profileSkills,
	profiles,
} from "../../src/db/schema.js";
import { aiSources } from "../../src/domain/ai-meta.js";
import { gapReasons } from "../../src/domain/gap.js";
import { stepStatuses, tipActions } from "../../src/domain/path.js";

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
			version: 1,
			goal: { kind: "role", roleId: "backend-ts" },
			weeklyHours: 10,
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
						reason: "goal" as const,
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
				reason: "goal" as const,
			})
			.run();

		db.delete(profiles).where(eq(profiles.id, profileId)).run();

		expect(db.select().from(profileSkills).all()).toHaveLength(0);
		expect(db.select().from(paths).all()).toHaveLength(0);
		expect(db.select().from(pathSteps).all()).toHaveLength(0);
	});

	it("rejects years of experience and weekly hours outside their ranges", () => {
		const profile = {
			name: "Sam",
			yearsExperience: 3,
			weeklyHours: 10,
			goal: { kind: "role", roleId: "backend-ts" } as const,
		};

		expect(
			failure(() =>
				db
					.insert(profiles)
					.values({ ...profile, yearsExperience: 61 })
					.run(),
			),
		).toBe("CHECK constraint failed: profiles_years_experience_range");
		expect(
			failure(() =>
				db
					.insert(profiles)
					.values({ ...profile, weeklyHours: 0 })
					.run(),
			),
		).toBe("CHECK constraint failed: profiles_weekly_hours_range");
	});

	it("rejects a goal that is not JSON", () => {
		expect(
			failure(() =>
				db.run(
					sql`INSERT INTO profiles (id, name, years_experience, weekly_hours, goal)
						VALUES ('p1', 'Sam', 3, 10, 'not json')`,
				),
			),
		).toBe("CHECK constraint failed: profiles_goal_is_json");
	});

	it("rejects the same custom name twice in one profile", () => {
		const profileId = insertProfile();
		db.insert(profileSkills)
			.values({ profileId, customName: "Deno", level: 2 })
			.run();

		expect(
			failure(() =>
				db
					.insert(profileSkills)
					.values({ profileId, customName: "Deno", level: 3 })
					.run(),
			),
		).toBe(
			"UNIQUE constraint failed: profile_skills.profile_id, profile_skills.custom_name",
		);
	});

	it("allows the same skill in two different profiles", () => {
		const first = insertProfile();
		const second = insertProfile();

		db.insert(profileSkills)
			.values([
				{ profileId: first, skillId: 26, level: 3 },
				{ profileId: second, skillId: 26, level: 1 },
			])
			.run();

		expect(db.select().from(profileSkills).all()).toHaveLength(2);
	});

	it("rejects a path with weekly hours outside 1 to 168", () => {
		const profileId = insertProfile();
		const path = {
			profileId,
			version: 1,
			goal: { kind: "role", roleId: "backend-ts" } as const,
			totalHours: 16,
		};

		for (const weeklyHours of [0, 169]) {
			expect(
				failure(() =>
					db
						.insert(paths)
						.values({ ...path, weeklyHours })
						.run(),
				),
			).toBe("CHECK constraint failed: paths_weekly_hours_range");
		}
	});

	it("rejects a path with negative total hours", () => {
		const profileId = insertProfile();

		expect(
			failure(() =>
				db
					.insert(paths)
					.values({
						profileId,
						version: 1,
						goal: { kind: "role", roleId: "backend-ts" },
						weeklyHours: 10,
						totalHours: -1,
					})
					.run(),
			),
		).toBe("CHECK constraint failed: paths_total_hours_not_negative");
	});

	describe("path versions (D27)", () => {
		const pathRow = (profileId: string, version: number) => ({
			profileId,
			version,
			goal: { kind: "role", roleId: "backend-ts" } as const,
			weeklyHours: 10,
			totalHours: 16,
		});

		it("allows versions 1 and 2 for one profile, and version 1 for each profile", () => {
			const sam = insertProfile();
			const kim = insertProfile();

			db.insert(paths)
				.values([pathRow(sam, 1), pathRow(sam, 2), pathRow(kim, 1)])
				.run();

			expect(db.select().from(paths).all()).toHaveLength(3);
		});

		it("rejects the same version twice for one profile", () => {
			const profileId = insertProfile();
			db.insert(paths).values(pathRow(profileId, 1)).run();

			expect(
				failure(() => db.insert(paths).values(pathRow(profileId, 1)).run()),
			).toBe("UNIQUE constraint failed: paths.profile_id, paths.version");
		});

		it("rejects version 0", () => {
			expect(
				failure(() =>
					db.insert(paths).values(pathRow(insertProfile(), 0)).run(),
				),
			).toBe("CHECK constraint failed: paths_version_positive");
		});
	});

	describe("path meta (D24)", () => {
		const setMeta = (aiSource: string | null, aiNote: string | null) =>
			db.run(
				sql`UPDATE paths SET ai_source = ${aiSource}, ai_note = ${aiNote}`,
			);

		it.each<{ label: string; source: string | null; note: string | null }>([
			{ label: "no meta", source: null, note: null },
			{ label: "an AI answer", source: "ai", note: null },
			{ label: "a fallback with a note", source: "fallback", note: "x" },
		])("accepts $label", ({ source, note }) => {
			insertPath(insertProfile());

			setMeta(source, note);

			expect(
				db
					.select({ aiSource: paths.aiSource, aiNote: paths.aiNote })
					.from(paths)
					.get(),
			).toEqual({ aiSource: source, aiNote: note });
		});

		it.each<{ label: string; source: string | null; note: string | null }>([
			{ label: "a fallback without a note", source: "fallback", note: null },
			{ label: "a fallback with an empty note", source: "fallback", note: "" },
			{ label: "an AI answer with a note", source: "ai", note: "x" },
			{ label: "a note without a source", source: null, note: "x" },
			{
				label: "a source other than ai or fallback",
				source: "none",
				note: null,
			},
		])("rejects $label", ({ source, note }) => {
			insertPath(insertProfile());

			expect(failure(() => setMeta(source, note))).toBe(
				"CHECK constraint failed: paths_ai_meta_fields",
			);
		});

		it("knows every source the domain has (a new one needs a new check)", () => {
			expect(aiSources).toEqual(["ai", "fallback"]);
		});
	});

	describe("path steps", () => {
		const step = (pathId: string) => ({
			pathId,
			position: 1,
			skillId: 26,
			fromLevel: 0,
			toLevel: 2,
			hours: 8,
			reason: "goal" as const,
		});

		it.each<{ label: string; patch: object; check: string }>([
			{
				label: "position 0",
				patch: { position: 0 },
				check: "path_steps_position_positive",
			},
			{
				label: "a from level of -1",
				patch: { fromLevel: -1 },
				check: "path_steps_from_level_range",
			},
			{
				label: "a to level of 6",
				patch: { toLevel: 6 },
				check: "path_steps_to_level_range",
			},
			{
				label: "0 hours",
				patch: { hours: 0 },
				check: "path_steps_hours_positive",
			},
		])("rejects $label", ({ patch, check }) => {
			const pathId = insertPath(insertProfile());

			expect(
				failure(() =>
					db
						.insert(pathSteps)
						.values({ ...step(pathId), ...patch })
						.run(),
				),
			).toBe(`CHECK constraint failed: ${check}`);
		});

		it.each<{ label: string; column: string; value: string; check: string }>([
			{
				label: "a reason that is not a gap reason",
				column: "reason",
				value: "because",
				check: "path_steps_reason_values",
			},
			{
				label: "a status other than todo, in-progress, done or skipped",
				column: "status",
				value: "started",
				check: "path_steps_status_values",
			},
		])("rejects $label", ({ column, value, check }) => {
			const pathId = insertPath(insertProfile());
			db.insert(pathSteps).values(step(pathId)).run();

			expect(
				failure(() =>
					db.run(
						sql`UPDATE path_steps SET ${sql.identifier(column)} = ${value}`,
					),
				),
			).toBe(`CHECK constraint failed: ${check}`);
		});

		it("accepts every gap reason and step status the domain uses", () => {
			const pathId = insertPath(insertProfile());
			const rows = gapReasons.flatMap((reason) =>
				stepStatuses.map((status) => ({ reason, status })),
			);

			db.insert(pathSteps)
				.values(
					rows.map((row, i) => ({ ...step(pathId), ...row, position: i + 1 })),
				)
				.run();

			expect(db.select().from(pathSteps).all()).toHaveLength(rows.length);
		});

		describe("AI tips (D22)", () => {
			it.each<{ label: string; patch: object }>([
				{ label: "a skip", patch: { tip: "skip", tipReason: "r" } },
				{
					label: "a shorten to exactly half",
					patch: { tip: "shorten", tipReason: "r", plannedHours: 16 },
				},
				{
					label: "a shorten by one hour",
					patch: { tip: "shorten", tipReason: "r", plannedHours: 9 },
				},
				{ label: "no tip", patch: {} },
			])("accepts $label", ({ patch }) => {
				const pathId = insertPath(insertProfile());

				db.insert(pathSteps)
					.values({ ...step(pathId), ...patch })
					.run();

				expect(db.select().from(pathSteps).all()).toHaveLength(1);
			});

			// The step has 8 hours.
			it.each<{ label: string; patch: object }>([
				{ label: "a tip without a reason", patch: { tip: "skip" } },
				{
					label: "a tip with an empty reason",
					patch: { tip: "skip", tipReason: "" },
				},
				{ label: "a reason without a tip", patch: { tipReason: "r" } },
				{ label: "planned hours without a tip", patch: { plannedHours: 10 } },
				{
					label: "a skip with planned hours",
					patch: { tip: "skip", tipReason: "r", plannedHours: 10 },
				},
				{
					label: "a shorten without planned hours",
					patch: { tip: "shorten", tipReason: "r" },
				},
				{
					label: "a shorten that does not lower the hours",
					patch: { tip: "shorten", tipReason: "r", plannedHours: 8 },
				},
				{
					label: "a shorten by more than half",
					patch: { tip: "shorten", tipReason: "r", plannedHours: 17 },
				},
				{
					label: "a tip other than shorten or skip",
					patch: { tip: "drop", tipReason: "r" },
				},
			])("rejects $label", ({ patch }) => {
				const pathId = insertPath(insertProfile());

				expect(
					failure(() =>
						db
							.insert(pathSteps)
							.values({ ...step(pathId), ...patch })
							.run(),
					),
				).toBe("CHECK constraint failed: path_steps_tip_fields");
			});

			it("knows every tip action the domain has (a new one needs a new check)", () => {
				expect(tipActions).toEqual(["shorten", "skip"]);
			});
		});

		it("rejects two steps at the same position in one path", () => {
			const pathId = insertPath(insertProfile());
			db.insert(pathSteps).values(step(pathId)).run();

			expect(
				failure(() =>
					db
						.insert(pathSteps)
						.values({ ...step(pathId), skillId: 33 })
						.run(),
				),
			).toBe(
				"UNIQUE constraint failed: path_steps.path_id, path_steps.position",
			);
		});

		it("accepts a step from level 0 (a new skill), and starts it as todo", () => {
			const pathId = insertPath(insertProfile());

			db.insert(pathSteps).values(step(pathId)).run();

			expect(db.select().from(pathSteps).get()).toMatchObject({
				fromLevel: 0,
				toLevel: 2,
				reason: "goal",
				status: "todo",
			});
		});
	});

	describe("gap choices", () => {
		it("stores an add with a target level and a remove without one", () => {
			const profileId = insertProfile();

			db.insert(gapChoices)
				.values([
					{ profileId, skillId: 33, choice: "add", targetLevel: 2 },
					{ profileId, skillId: 26, choice: "remove" },
				])
				.run();

			expect(db.select().from(gapChoices).all()).toHaveLength(2);
		});

		it.each<{ label: string; row: object }>([
			{ label: "an add without a target level", row: { choice: "add" } },
			{
				label: "an add with target level 6",
				row: { choice: "add", targetLevel: 6 },
			},
			{
				label: "a remove with a target level",
				row: { choice: "remove", targetLevel: 2 },
			},
		])("rejects $label", ({ row }) => {
			const profileId = insertProfile();

			expect(
				failure(() =>
					db
						.insert(gapChoices)
						.values({ profileId, skillId: 33, choice: "add", ...row })
						.run(),
				),
			).toBe("CHECK constraint failed: gap_choices_target_level_for_add_only");
		});

		it("rejects a choice other than add or remove", () => {
			const profileId = insertProfile();

			expect(
				failure(() =>
					db.run(
						sql`INSERT INTO gap_choices (profile_id, skill_id, choice)
							VALUES (${profileId}, 33, 'skip')`,
					),
				),
			).toBe("CHECK constraint failed: gap_choices_choice_values");
		});

		it("rejects two choices for the same skill in one profile", () => {
			const profileId = insertProfile();
			db.insert(gapChoices)
				.values({ profileId, skillId: 33, choice: "remove" })
				.run();

			expect(
				failure(() =>
					db
						.insert(gapChoices)
						.values({ profileId, skillId: 33, choice: "add", targetLevel: 2 })
						.run(),
				),
			).toBe(
				"UNIQUE constraint failed: gap_choices.profile_id, gap_choices.skill_id",
			);
		});

		it("deletes the choices with the profile", () => {
			const profileId = insertProfile();
			db.insert(gapChoices)
				.values({ profileId, skillId: 33, choice: "remove" })
				.run();

			db.delete(profiles).where(eq(profiles.id, profileId)).run();

			expect(db.select().from(gapChoices).all()).toEqual([]);
		});
	});
});
