import {
	type AgentAnswer,
	type AiStatus,
	type Catalog,
	maxChatText,
} from "../api/schemas.js";
import type { AiMeta } from "../domain/ai-meta.js";
import * as field from "../domain/fields.js";
import {
	type About,
	aboutSchema,
	type Goal,
	goalSchema,
	type NewProfile,
	type ProfileSkill,
	profileSkillsSchema,
} from "../domain/profile.js";

// The page's logic without the browser (D32): what the badge says, and how
// the page's forms become what the API takes. The server checks everything
// again.

/**
 * The badge after an answer: a fallback turns it to off, an AI answer to on,
 * and an answer that did not use AI leaves it as it was.
 */
export function nextAiStatus(
	current: AiStatus,
	meta: AiMeta | undefined,
): AiStatus {
	if (meta === undefined) return current;
	return meta.source === "ai" ? "on" : "off";
}

/** What a form gives: FormData, or a stand-in in tests. */
export type Fields = {
	get(name: string): unknown;
	getAll(name: string): unknown[];
};

const text = (value: unknown): string =>
	typeof value === "string" ? value.trim() : "";

/** The value of a whole-number field, or NaN for an empty or broken one, which the schema refuses. */
const whole = (value: unknown): number =>
	text(value) === "" ? Number.NaN : Number(text(value));

export type FormResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly message: string };

/** Field names as the form shows them. */
const fieldNames: Readonly<Record<string, string>> = {
	yearsOfExperience: "years of experience",
	weeklyHours: "hours a week",
	roleId: "role",
	description: "project",
};

/**
 * The first problem the schema found, in words for the form. A list index
 * becomes the row's name when there is one, else its number from 1.
 */
function firstIssue(
	issues: readonly { path: PropertyKey[]; message: string }[],
	rowNames: readonly string[] = [],
): string {
	const issue = issues[0];
	if (issue === undefined) return "something in the form is not valid";
	const where = issue.path
		.map((key) =>
			typeof key === "number"
				? (rowNames[key] ?? `row ${key + 1}`)
				: (fieldNames[String(key)] ?? String(key)),
		)
		.join(" ");
	return where === "" ? issue.message : `${where}: ${issue.message}`;
}

/**
 * The skill rows: a name the graph knows becomes that skill (case ignored),
 * any other name stays as the user wrote it. Empty rows are left out.
 */
export function skillsFromFields(
	fields: Fields,
	catalog: Pick<Catalog, "skills">,
): FormResult<ProfileSkill[]> {
	const byName = new Map(
		catalog.skills.map((s) => [s.name.toLowerCase(), s.id]),
	);
	const levels = fields.getAll("skill-level");
	const rows = fields
		.getAll("skill-name")
		.map((value, i) => ({ name: text(value), level: whole(levels[i]) }))
		.filter((row) => row.name !== "");
	const skills = rows.map(({ name, level }) => {
		const skillId = byName.get(name.toLowerCase());
		return skillId === undefined
			? { customName: name, level }
			: { skillId, level };
	});
	const parsed = profileSkillsSchema.safeParse(skills);
	if (parsed.success) return { ok: true, value: parsed.data };
	const names = rows.map((row) => row.name);
	return {
		ok: false,
		message: `skills: ${firstIssue(parsed.error.issues, names)}`,
	};
}

/**
 * The goal part of the form: a role, a stack of skills, or a project with
 * the suggested skills the user ticked (D19), each at the level shown.
 */
export function goalFromFields(fields: Fields): FormResult<Goal> {
	const kind = text(fields.get("goal-kind"));
	let goal: unknown = { kind };
	if (kind === "role") {
		goal = { kind, roleId: text(fields.get("role")) };
	} else if (kind === "stack") {
		const skillIds = fields.getAll("stack").map(whole);
		if (skillIds.length === 0) {
			return { ok: false, message: "goal: pick at least one skill" };
		}
		goal = { kind, skillIds };
	} else if (kind === "project") {
		const skills = fields.getAll("pick").map((id) => ({
			skillId: whole(id),
			level: whole(fields.get(`pick-level-${text(id)}`)),
		}));
		if (skills.length === 0) {
			return {
				ok: false,
				message: "goal: find the skills for your project and tick at least one",
			};
		}
		goal = { kind, description: text(fields.get("project")), skills };
	}
	const parsed = goalSchema.safeParse(goal);
	return parsed.success
		? { ok: true, value: parsed.data }
		: { ok: false, message: `goal: ${firstIssue(parsed.error.issues)}` };
}

/** A skill to add to the gap (D7): a skill from the graph, and the level to reach. */
export function gapSkillFromFields(
	fields: Fields,
	catalog: Pick<Catalog, "skills">,
): FormResult<{ skillId: number; targetLevel: number }> {
	const name = text(fields.get("gap-skill"));
	if (name === "") return { ok: false, message: "write the skill to add" };
	const skill = catalog.skills.find(
		(s) => s.name.toLowerCase() === name.toLowerCase(),
	);
	if (skill === undefined) {
		return {
			ok: false,
			message: `${name} is not in the skill graph: pick a skill from the list`,
		};
	}
	const level = field.level.safeParse(whole(fields.get("gap-level")));
	return level.success
		? { ok: true, value: { skillId: skill.id, targetLevel: level.data } }
		: { ok: false, message: `target level: ${firstIssue(level.error.issues)}` };
}

/** Name, years and hours, for a new profile and for a change to one (D35). */
export function aboutFromFields(fields: Fields): FormResult<About> {
	const parsed = aboutSchema.safeParse({
		name: text(fields.get("name")),
		yearsOfExperience: whole(fields.get("years")),
		weeklyHours: whole(fields.get("hours")),
	});
	return parsed.success
		? { ok: true, value: parsed.data }
		: { ok: false, message: firstIssue(parsed.error.issues) };
}

/** A new profile from the whole form. */
export function newProfileFromFields(
	fields: Fields,
	catalog: Pick<Catalog, "skills">,
): FormResult<NewProfile> {
	const skills = skillsFromFields(fields, catalog);
	if (!skills.ok) return skills;
	const goal = goalFromFields(fields);
	if (!goal.ok) return goal;
	const about = aboutFromFields(fields);
	if (!about.ok) return about;
	return {
		ok: true,
		value: { ...about.value, skills: skills.value, goal: goal.value },
	};
}

/** A goal skill the coach asked the user to confirm skipping (D28). */
type SkipToConfirm = AgentAnswer["confirmSkips"][number];

/**
 * The coach's confirm list: of the skills it offered, the checked ones to
 * skip and the unchecked ones to keep. At least one must be checked; a
 * value it did not offer is left out.
 */
export function skipsFromFields(
	fields: Fields,
	offered: readonly SkipToConfirm[],
): FormResult<{ skip: SkipToConfirm[]; keep: SkipToConfirm[] }> {
	const checked = new Set(fields.getAll("confirm-skip").map(whole));
	const skip = offered.filter((s) => checked.has(s.skillId));
	if (skip.length === 0) {
		return { ok: false, message: "check at least one skill to skip" };
	}
	const keep = offered.filter((s) => !checked.has(s.skillId));
	return { ok: true, value: { skip, keep } };
}

/** A message to the coach (D30): not empty, and not longer than the server takes. */
export function chatMessageFromFields(fields: Fields): FormResult<string> {
	const message = text(fields.get("message"));
	if (message === "") {
		return { ok: false, message: "write a message to the coach first" };
	}
	if (message.length > maxChatText) {
		return {
			ok: false,
			message: `a message can have at most ${maxChatText} characters`,
		};
	}
	return { ok: true, value: message };
}
