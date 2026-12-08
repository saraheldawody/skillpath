import { z } from "zod";
import * as field from "./fields.js";

const skillName = z.string().min(1);

const kebabId = z
	.string()
	.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be kebab-case");

export const skillSchema = z.strictObject({
	id: field.skillId,
	name: skillName,
	parent_id: field.skillId.nullable(),
});

export const roleSchema = z.strictObject({
	id: kebabId,
	name: z.string().min(1),
	skills: z
		.array(
			z.strictObject({
				skillId: field.skillId,
				skillName,
				level: field.level,
			}),
		)
		.min(1),
});

export const prereqSchema = z.strictObject({
	before: field.skillId,
	beforeName: skillName,
	after: field.skillId,
	afterName: skillName,
});

export const estimatesSchema = z.strictObject({
	defaultHoursPerLevel: z.number().positive(),
	overrides: z.array(
		z.strictObject({
			skillId: field.skillId,
			skillName,
			hoursPerLevel: z.number().positive(),
		}),
	),
});

/**
 * One practical action that raises a skill from requiredLevel to unlocksLevel
 * (D37). parseDataset checks the rules this schema cannot: the id starts with
 * the skill's name, the name matches skills.json, the level range goes up,
 * and no id is used twice.
 */
export const taskSchema = z.strictObject({
	id: kebabId,
	skillId: field.skillId,
	skillName,
	requiredLevel: field.level,
	unlocksLevel: field.level,
	description: z.string().min(1),
});

/** Read-only all the way down, for data that is loaded once and shared by every request. */
export type DeepReadonly<T> = T extends readonly (infer U)[]
	? readonly DeepReadonly<U>[]
	: T extends object
		? { readonly [K in keyof T]: DeepReadonly<T[K]> }
		: T;

export type Skill = DeepReadonly<z.infer<typeof skillSchema>>;
export type Role = DeepReadonly<z.infer<typeof roleSchema>>;
export type Prereq = DeepReadonly<z.infer<typeof prereqSchema>>;
export type Estimates = DeepReadonly<z.infer<typeof estimatesSchema>>;
export type Task = DeepReadonly<z.infer<typeof taskSchema>>;

/** The five data files after JSON.parse, before any validation. */
export type RawData = {
	skills: unknown;
	roles: unknown;
	prereqs: unknown;
	estimates: unknown;
	tasks: unknown;
};

/** The data files after validation. Loaded once at startup and shared, so nothing can change it. */
export type Dataset = {
	readonly skills: readonly Skill[];
	readonly skillsById: ReadonlyMap<number, Skill>;
	readonly roles: readonly Role[];
	readonly prereqs: readonly Prereq[];
	readonly estimates: Estimates;
	readonly tasks: readonly Task[];
};

export class DataError extends Error {
	readonly problems: readonly string[];

	constructor(problems: readonly string[]) {
		const count = `${problems.length} ${problems.length === 1 ? "problem" : "problems"}`;
		super(
			`Invalid data files (${count}):\n${problems.map((p) => `- ${p}`).join("\n")}`,
		);
		this.name = "DataError";
		this.problems = problems;
	}
}

/**
 * Validates the data files and checks that every skill reference exists and
 * uses the skill's exact name. Throws a DataError that lists every problem.
 */
export function parseDataset(raw: RawData): Dataset {
	const problems: string[] = [];
	const skills = parseFile(
		"skills.json",
		z.array(skillSchema),
		raw.skills,
		problems,
	);
	const roles = parseFile(
		"roles.json",
		z.array(roleSchema),
		raw.roles,
		problems,
	);
	const prereqs = parseFile(
		"prereqs.json",
		z.array(prereqSchema),
		raw.prereqs,
		problems,
	);
	const estimates = parseFile(
		"estimates.json",
		estimatesSchema,
		raw.estimates,
		problems,
	);
	const tasks = parseFile(
		"tasks.json",
		z.array(taskSchema),
		raw.tasks,
		problems,
	);
	if (
		skills === undefined ||
		roles === undefined ||
		prereqs === undefined ||
		estimates === undefined ||
		tasks === undefined
	) {
		throw new DataError(problems);
	}

	const skillsById = new Map<number, Skill>();
	for (const skill of skills) {
		if (skillsById.has(skill.id)) {
			problems.push(`skills.json: skill id ${skill.id} is used more than once`);
		}
		skillsById.set(skill.id, skill);
	}
	for (const skill of skills) {
		if (skill.parent_id !== null && !skillsById.has(skill.parent_id)) {
			problems.push(
				`skills.json: skill ${skill.id} ("${skill.name}") has parent ${skill.parent_id}, which does not exist`,
			);
		}
	}

	const checkRef = (where: string, id: number, name: string): void => {
		const skill = skillsById.get(id);
		if (skill === undefined) {
			problems.push(
				`${where} points to skill ${id} ("${name}"), which does not exist in skills.json`,
			);
		} else if (skill.name !== name) {
			problems.push(
				`${where} names skill ${id} "${name}", but skills.json calls it "${skill.name}"`,
			);
		}
	};
	for (const role of roles) {
		for (const s of role.skills) {
			checkRef(`roles.json: role "${role.id}"`, s.skillId, s.skillName);
		}
	}
	for (const [i, p] of prereqs.entries()) {
		const where = `prereqs.json: pair ${i + 1} (${p.beforeName} -> ${p.afterName})`;
		checkRef(where, p.before, p.beforeName);
		checkRef(where, p.after, p.afterName);
	}
	for (const o of estimates.overrides) {
		checkRef("estimates.json: an override", o.skillId, o.skillName);
	}
	const taskIds = new Set<string>();
	for (const task of tasks) {
		const where = `tasks.json: task "${task.id}"`;
		if (taskIds.has(task.id)) {
			problems.push(`tasks.json: task id "${task.id}" is used more than once`);
		}
		taskIds.add(task.id);
		// The skill's real name when it exists, so a wrong skillName is reported once, by checkRef.
		const prefix = `${kebabName(skillsById.get(task.skillId)?.name ?? task.skillName)}-`;
		if (!task.id.startsWith(prefix)) {
			problems.push(
				`${where} must start with "${prefix}", its skill's name in kebab-case`,
			);
		}
		if (task.requiredLevel >= task.unlocksLevel) {
			problems.push(
				`${where} has requiredLevel ${task.requiredLevel} and unlocksLevel ${task.unlocksLevel}, but unlocksLevel must be above requiredLevel`,
			);
		}
		checkRef(where, task.skillId, task.skillName);
	}

	if (problems.length > 0) {
		throw new DataError(problems);
	}
	return { skills, skillsById, roles, prereqs, estimates, tasks };
}

/** A skill's name in kebab-case, which starts each of its task ids: "Node.js" gives "node-js". */
export function kebabName(name: string): string {
	return name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
}

function parseFile<T>(
	file: string,
	schema: z.ZodType<T>,
	value: unknown,
	problems: string[],
): T | undefined {
	const result = schema.safeParse(value);
	if (result.success) {
		return result.data;
	}
	for (const issue of result.error.issues) {
		problems.push(`${file} at ${formatPath(issue.path)}: ${issue.message}`);
	}
	return undefined;
}

/** What the data files hold, in one line, for `pnpm seed`. */
export function describeDataset(dataset: Dataset): string {
	const { skills, prereqs, roles, tasks } = dataset;
	return `The data files are valid: ${skills.length} skills, ${prereqs.length} prerequisites, ${roles.length} roles and ${tasks.length} tasks, with the hour estimates. Nothing to write: the server reads them each time it starts.`;
}

function formatPath(path: readonly PropertyKey[]): string {
	const text = path
		.map((key) => (typeof key === "number" ? `[${key}]` : `.${String(key)}`))
		.join("")
		.replace(/^\./, "");
	return text === "" ? "(top level)" : text;
}
