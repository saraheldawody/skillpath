import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	sqliteTable,
	text,
	uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { aiSources } from "../domain/ai-meta.js";
import { gapReasons } from "../domain/gap.js";
import { stepStatuses, tipActions } from "../domain/path.js";
import type { Goal } from "../domain/profile.js";

/** Allowed values as an SQL list: 'todo', 'done', 'skipped'. The values are constants, never user input. */
const sqlList = (values: readonly string[]) =>
	sql.raw(values.map((value) => `'${value}'`).join(", "));

// Skill ids point into data/skills.json, not into a table, so they have no
// foreign key. The app checks them against the skill graph.

export const profiles = sqliteTable(
	"profiles",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => crypto.randomUUID()),
		name: text("name").notNull(),
		yearsExperience: integer("years_experience").notNull(),
		weeklyHours: integer("weekly_hours").notNull(),
		// Parsed with goalSchema on every read; the database only checks it is JSON.
		goal: text("goal", { mode: "json" }).$type<Goal>().notNull(),
		createdAt: integer("created_at", { mode: "timestamp" })
			.notNull()
			.default(sql`(unixepoch())`),
	},
	(t) => [
		check(
			"profiles_years_experience_range",
			sql`${t.yearsExperience} BETWEEN 0 AND 60`,
		),
		check(
			"profiles_weekly_hours_range",
			sql`${t.weeklyHours} BETWEEN 1 AND 168`,
		),
		check("profiles_goal_is_json", sql`json_valid(${t.goal})`),
	],
);

export const profileSkills = sqliteTable(
	"profile_skills",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		profileId: text("profile_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		skillId: integer("skill_id"),
		customName: text("custom_name"),
		level: integer("level").notNull(),
	},
	(t) => [
		check("profile_skills_level_range", sql`${t.level} BETWEEN 1 AND 5`),
		check(
			"profile_skills_id_or_custom_name",
			sql`(${t.skillId} IS NULL) <> (${t.customName} IS NULL)`,
		),
		uniqueIndex("profile_skills_profile_skill_unique").on(
			t.profileId,
			t.skillId,
		),
		uniqueIndex("profile_skills_profile_custom_name_unique").on(
			t.profileId,
			t.customName,
		),
	],
);

/** Skills the user added to or removed from their gap. One row per skill: the latest choice wins. */
export const gapChoices = sqliteTable(
	"gap_choices",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		profileId: text("profile_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		skillId: integer("skill_id").notNull(),
		choice: text("choice", { enum: ["add", "remove"] }).notNull(),
		// Only for "add": the level the user wants to reach.
		targetLevel: integer("target_level"),
	},
	(t) => [
		check("gap_choices_choice_values", sql`${t.choice} IN ('add', 'remove')`),
		check(
			"gap_choices_target_level_for_add_only",
			// IS NOT NULL matters: NULL BETWEEN 1 AND 5 is NULL, and SQLite lets a NULL check pass.
			sql`(${t.choice} = 'add' AND ${t.targetLevel} IS NOT NULL AND ${t.targetLevel} BETWEEN 1 AND 5) OR (${t.choice} = 'remove' AND ${t.targetLevel} IS NULL)`,
		),
		uniqueIndex("gap_choices_profile_skill_unique").on(t.profileId, t.skillId),
	],
);

export const paths = sqliteTable(
	"paths",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => crypto.randomUUID()),
		profileId: text("profile_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		// 1, 2, 3... per profile (D27). No default here: every insert must give one.
		version: integer("version").notNull(),
		// The goal the path was made for, copied so later profile edits don't change it.
		goal: text("goal", { mode: "json" }).$type<Goal>().notNull(),
		// Also copied: the weeks of a saved path stay as they were planned.
		weeklyHours: integer("weekly_hours").notNull(),
		totalHours: integer("total_hours").notNull(),
		createdAt: integer("created_at", { mode: "timestamp" })
			.notNull()
			.default(sql`(unixepoch())`),
		// How the AI tips were made (D24). Both empty when the AI was not asked.
		aiSource: text("ai_source", { enum: aiSources }),
		aiNote: text("ai_note"),
	},
	(t) => [
		check("paths_weekly_hours_range", sql`${t.weeklyHours} BETWEEN 1 AND 168`),
		check("paths_total_hours_not_negative", sql`${t.totalHours} >= 0`),
		check("paths_goal_is_json", sql`json_valid(${t.goal})`),
		check("paths_version_positive", sql`${t.version} >= 1`),
		uniqueIndex("paths_profile_version_unique").on(t.profileId, t.version),
		check(
			"paths_ai_meta_fields",
			// IS and coalesce matter, as in path_steps_tip_fields: a NULL check passes.
			sql`(${t.aiSource} IS NULL AND ${t.aiNote} IS NULL)
				OR (${t.aiSource} IS 'ai' AND ${t.aiNote} IS NULL)
				OR (${t.aiSource} IS 'fallback' AND coalesce(${t.aiNote}, '') <> '')`,
		),
	],
);

export const pathSteps = sqliteTable(
	"path_steps",
	{
		id: integer("id").primaryKey({ autoIncrement: true }),
		pathId: text("path_id")
			.notNull()
			.references(() => paths.id, { onDelete: "cascade" }),
		position: integer("position").notNull(),
		skillId: integer("skill_id").notNull(),
		fromLevel: integer("from_level").notNull(),
		toLevel: integer("to_level").notNull(),
		hours: integer("hours").notNull(),
		reason: text("reason", { enum: gapReasons }).notNull(),
		status: text("status", { enum: stepStatuses }).notNull().default("todo"),
		// An AI tip that changed the step (D22): its action and reason, and for
		// a shorten, the hours planned before it. All three are empty otherwise.
		tip: text("tip", { enum: tipActions }),
		tipReason: text("tip_reason"),
		plannedHours: integer("planned_hours"),
	},
	(t) => [
		check("path_steps_position_positive", sql`${t.position} >= 1`),
		check("path_steps_from_level_range", sql`${t.fromLevel} BETWEEN 0 AND 5`),
		check("path_steps_to_level_range", sql`${t.toLevel} BETWEEN 1 AND 5`),
		check("path_steps_level_goes_up", sql`${t.toLevel} > ${t.fromLevel}`),
		check("path_steps_hours_positive", sql`${t.hours} > 0`),
		check(
			"path_steps_reason_values",
			sql`${t.reason} IN (${sqlList(gapReasons)})`,
		),
		check(
			"path_steps_status_values",
			sql`${t.status} IN (${sqlList(stepStatuses)})`,
		),
		check(
			"path_steps_tip_fields",
			// IS and coalesce matter: a comparison with NULL is NULL, and SQLite
			// lets a NULL check pass. A shorten lowers the hours by at most half.
			sql`(${t.tip} IS NULL AND ${t.tipReason} IS NULL AND ${t.plannedHours} IS NULL)
				OR (${t.tip} IS 'skip' AND coalesce(${t.tipReason}, '') <> '' AND ${t.plannedHours} IS NULL)
				OR (${t.tip} IS 'shorten' AND coalesce(${t.tipReason}, '') <> ''
					AND coalesce(${t.plannedHours}, 0) > ${t.hours} AND ${t.hours} * 2 >= ${t.plannedHours})`,
		),
		uniqueIndex("path_steps_path_position_unique").on(t.pathId, t.position),
	],
);

/** Who wrote a turn of the coach chat (D36). */
export const chatRoles = ["user", "assistant"] as const;

/** The coach chat, saved so the server owns its history (D36). */
export const coachTurns = sqliteTable(
	"coach_turns",
	{
		// Also the chat's order: created_at counts whole seconds only.
		id: integer("id").primaryKey({ autoIncrement: true }),
		profileId: text("profile_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		role: text("role", { enum: chatRoles }).notNull(),
		// The user's message, or the coach's reply.
		text: text("text").notNull(),
		// The rest of a coach answer: changes, confirmSkips and meta, checked
		// with the answer schema when read. Empty for the user's turns.
		answer: text("answer", { mode: "json" }).$type<unknown>(),
		createdAt: integer("created_at", { mode: "timestamp" })
			.notNull()
			.default(sql`(unixepoch())`),
	},
	(t) => [
		check("coach_turns_role_values", sql`${t.role} IN (${sqlList(chatRoles)})`),
		check("coach_turns_text_length", sql`length(${t.text}) BETWEEN 1 AND 2000`),
		check(
			"coach_turns_answer_fields",
			// IS and coalesce matter, as in path_steps_tip_fields: a NULL check passes.
			sql`(${t.role} IS 'user' AND ${t.answer} IS NULL)
				OR (${t.role} IS 'assistant' AND json_valid(coalesce(${t.answer}, '')))`,
		),
		index("coach_turns_profile_order").on(t.profileId, t.id),
	],
);

/**
 * The tasks a profile has done (D37). Kept per profile, not per path, so
 * they survive a replan. A task id points into data/tasks.json, so like a
 * skill id it has no foreign key; a row is there only while the task is done.
 */
export const taskProgress = sqliteTable(
	"task_progress",
	{
		profileId: text("profile_id")
			.notNull()
			.references(() => profiles.id, { onDelete: "cascade" }),
		taskId: text("task_id").notNull(),
		completedAt: integer("completed_at", { mode: "timestamp" })
			.notNull()
			.default(sql`(unixepoch())`),
	},
	(t) => [
		check("task_progress_task_id_not_empty", sql`length(${t.taskId}) > 0`),
		uniqueIndex("task_progress_profile_task_unique").on(t.profileId, t.taskId),
	],
);
