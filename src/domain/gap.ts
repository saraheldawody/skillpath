import { z } from "zod";
import type { Role } from "./data.js";
import * as field from "./fields.js";
import type { SkillGraph } from "./graph.js";
import type { GapChoice, Goal, Profile, ProfileSkill } from "./profile.js";

/** Target level when none is given: skills from a stack goal, and skills the user adds. */
export const defaultTargetLevel = 3;
/** Target level for the parent skills of a target: "to learn React you need some JavaScript". */
export const prerequisiteLevel = 2;

/** Why a skill is in the gap. The database checks path steps against the same list. */
export const gapReasons = ["goal", "prerequisite", "added-by-user"] as const;

export const gapItemSchema = z.strictObject({
	skillId: field.skillId,
	skillName: z.string(),
	currentLevel: field.currentLevel,
	targetLevel: field.level,
	reason: z.enum(gapReasons),
});

export type GapItem = z.infer<typeof gapItemSchema>;
export type GapReason = GapItem["reason"];

/** What computeGap needs from the data files. */
export type GapData = { graph: SkillGraph; roles: readonly Role[] };

/** When a skill is wanted for several reasons, the strongest one is shown. */
const strength = {
	goal: 3,
	"added-by-user": 2,
	prerequisite: 1,
} as const satisfies Record<GapReason, number>;

/**
 * The user's level in each graph skill they know, directly or through a
 * child skill. Each step up the tree counts one level less: TypeScript 4
 * gives JavaScript 3, and Angular 5 gives TypeScript 4 and JavaScript 3.
 * A custom name counts when findSkillByName matches it to a graph skill.
 */
export function currentLevels(
	skills: readonly ProfileSkill[],
	graph: SkillGraph,
): ReadonlyMap<number, number> {
	const levels = new Map<number, number>();
	const raise = (skillId: number, level: number): void => {
		if (level > (levels.get(skillId) ?? 0)) levels.set(skillId, level);
	};
	for (const skill of skills) {
		const skillId =
			"skillId" in skill
				? skill.skillId
				: graph.findSkillByName(skill.customName)?.id;
		if (skillId === undefined) continue;
		raise(skillId, skill.level);
		for (const [i, ancestor] of graph.ancestors(skillId).entries()) {
			raise(ancestor.id, skill.level - (i + 1));
		}
	}
	return levels;
}

/**
 * The skills the user still has to learn for their goal, and to what level.
 *
 * 1. Targets come from the goal: a role's skill list, or the chosen skills at level 3.
 * 2. Skills the user added are targets too; skills the user removed are dropped,
 *    so removing a goal skill also drops the prerequisites only it needed.
 * 3. Each target's parent skills are prerequisites at level 2.
 * 4. A skill is in the gap when the user's current level is below its target.
 *
 * Prerequisites come before the skills that need them.
 */
export function computeGap(
	profile: Pick<Profile, "skills" | "goal" | "gapChoices">,
	data: GapData,
): GapItem[] {
	const removed = new Set<number>();
	const added: Target[] = [];
	for (const choice of profile.gapChoices) {
		if (choice.choice === "remove") {
			removed.add(choice.skillId);
		} else {
			added.push({
				skillId: choice.skillId,
				targetLevel: choice.targetLevel,
				reason: "added-by-user",
			});
		}
	}

	// A Map keeps insertion order, so each skill stays where it was first wanted.
	const wanted = new Map<number, { targetLevel: number; reason: GapReason }>();
	const want = ({ skillId, targetLevel, reason }: Target): void => {
		if (removed.has(skillId)) return;
		const earlier = wanted.get(skillId);
		wanted.set(skillId, {
			targetLevel: Math.max(earlier?.targetLevel ?? 0, targetLevel),
			reason:
				earlier !== undefined && strength[earlier.reason] >= strength[reason]
					? earlier.reason
					: reason,
		});
	};

	for (const target of [...goalTargets(profile.goal, data.roles), ...added]) {
		if (removed.has(target.skillId)) continue;
		const ancestors = data.graph.ancestors(target.skillId).toReversed();
		for (const ancestor of ancestors) {
			want({
				skillId: ancestor.id,
				targetLevel: prerequisiteLevel,
				reason: "prerequisite",
			});
		}
		want(target);
	}

	const current = currentLevels(profile.skills, data.graph);
	const gap: GapItem[] = [];
	for (const [skillId, { targetLevel, reason }] of wanted) {
		const currentLevel = current.get(skillId) ?? 0;
		if (currentLevel >= targetLevel) continue;
		const skill = data.graph.getSkill(skillId);
		if (skill === undefined) {
			throw new Error(`skill ${skillId} is not in skills.json`);
		}
		gap.push({
			skillId,
			skillName: skill.name,
			currentLevel,
			targetLevel,
			reason,
		});
	}
	return gap;
}

type Target = { skillId: number; targetLevel: number; reason: GapReason };

/**
 * Whether the user may make this gap choice, by hand or through the agent
 * (D28): the skill must be in skills.json, and a skill added must be above
 * the level the user already has.
 */
export function checkGapChoice(
	profile: Pick<Profile, "skills">,
	choice: GapChoice,
	graph: SkillGraph,
): { ok: true } | { ok: false; reason: string } {
	const skill = graph.getSkill(choice.skillId);
	if (skill === undefined) {
		return { ok: false, reason: `skill ${choice.skillId} does not exist` };
	}
	if (choice.choice === "add") {
		const current = currentLevels(profile.skills, graph).get(skill.id);
		if (current !== undefined && current >= choice.targetLevel) {
			return {
				ok: false,
				reason: `you already have ${skill.name} at level ${current}, which meets target level ${choice.targetLevel}`,
			};
		}
	}
	return { ok: true };
}

function roleSkills(roleId: string, roles: readonly Role[]): Role["skills"] {
	const role = roles.find((r) => r.id === roleId);
	if (role === undefined) {
		throw new Error(`role "${roleId}" is not in roles.json`);
	}
	return role.skills;
}

function goalTargets(goal: Goal, roles: readonly Role[]): Target[] {
	if (goal.kind === "role" || goal.kind === "project") {
		const skills =
			goal.kind === "role" ? roleSkills(goal.roleId, roles) : goal.skills;
		return skills.map((s) => ({
			skillId: s.skillId,
			targetLevel: s.level,
			reason: "goal",
		}));
	}
	return goal.skillIds.map((skillId) => ({
		skillId,
		targetLevel: defaultTargetLevel,
		reason: "goal",
	}));
}
