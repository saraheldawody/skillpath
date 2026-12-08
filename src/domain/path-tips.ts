import { z } from "zod";
import type { SkillGraph } from "./graph.js";
import {
	type PathStep,
	type StepStatus,
	type StepTip,
	weeksFor,
} from "./path.js";
import type { ProfileSkill } from "./profile.js";
import { tidyText } from "./text.js";

// AI job B: "you can skip this, you already know X" (D21). The AI suggests a
// change per step; the checks here decide which changes the path gets.

/** Longer reasons are cut, so one answer cannot fill the screen. */
export const maxTipReasonLength = 200;

/**
 * The answer the AI is asked for: one item per step. It is loose on purpose:
 * a made-up step or a tip that breaks a rule is dropped by checkPathTips
 * instead of failing the whole answer.
 */
export const pathTipsAnswerSchema = z.object({
	steps: z.array(
		z.object({
			skillId: z.number().describe("The step's id from the path list"),
			action: z.enum(["keep", "shorten", "skip"]),
			hours: z
				.number()
				.optional()
				.describe("The step's new hours, only for shorten"),
			basedOn: z
				.string()
				.optional()
				.describe(
					"For shorten and skip: the learner's skill that makes the step shorter or not needed, written as in their list",
				),
			reason: z
				.string()
				.optional()
				.describe(
					"For shorten and skip: one short sentence that names the basedOn skill",
				),
		}),
	),
});

export type PathTipsAnswer = z.infer<typeof pathTipsAnswerSchema>;

/** A skill the user listed, by the name they see, and the graph skill it is, if any. */
export type KnownSkill = {
	readonly name: string;
	readonly level: number;
	readonly skillId: number | undefined;
};

/** What a step needs for the checks. */
export type TipStep = Pick<
	PathStep,
	"skillId" | "toLevel" | "hours" | "reason"
>;

/** A change that passed the checks, for one step. */
export type StepChange =
	| {
			readonly action: "shorten";
			readonly hours: number;
			readonly reason: string;
	  }
	| { readonly action: "skip"; readonly reason: string };

/** The user's skills as the AI sees them: graph skills by name, custom skills as written. */
export function knownSkills(
	skills: readonly ProfileSkill[],
	graph: SkillGraph,
): KnownSkill[] {
	return skills.flatMap((skill): KnownSkill[] => {
		if ("skillId" in skill) {
			const found = graph.getSkill(skill.skillId);
			return found === undefined
				? []
				: [{ name: found.name, level: skill.level, skillId: found.id }];
		}
		return [
			{
				name: skill.customName,
				level: skill.level,
				skillId: graph.findSkillByName(skill.customName)?.id,
			},
		];
	});
}

/**
 * Hours after a shorten tip: the AI's hours rounded up, but never below half
 * the planned hours (D21). Undefined when that would not lower the hours, so
 * a 1-hour step cannot be shortened.
 */
export function shortenedHours(
	planned: number,
	proposed: number | undefined,
): number | undefined {
	if (proposed === undefined) return undefined;
	const hours = Math.max(Math.ceil(proposed), Math.ceil(planned / 2));
	return hours < planned ? hours : undefined;
}

/**
 * The AI's answer, checked against the path and the user's skills (D21).
 * A tip is kept only when:
 * - its step is in the path (made-up steps are ignored; for a repeated step,
 *   the first item counts);
 * - basedOn is a skill the user listed, other than the step's own skill, and
 *   the reason names it;
 * - shorten lowers the hours, by at most half;
 * - skip is for a prerequisite step, and the basedOn skill's level reaches
 *   the step's target level. Goal steps and steps the user added are never
 *   skipped.
 * Any other tip leaves its step as it is.
 */
export function checkPathTips(
	answer: PathTipsAnswer,
	steps: readonly TipStep[],
	known: readonly KnownSkill[],
): ReadonlyMap<number, StepChange> {
	const bySkill = new Map(steps.map((step) => [step.skillId, step]));
	const answered = new Set<number>();
	const changes = new Map<number, StepChange>();
	for (const item of answer.steps) {
		const step = bySkill.get(item.skillId);
		if (step === undefined || answered.has(step.skillId)) continue;
		answered.add(step.skillId);
		const change = checkTip(item, step, known);
		if (change !== undefined) changes.set(step.skillId, change);
	}
	return changes;
}

type AnswerItem = PathTipsAnswer["steps"][number];

function checkTip(
	item: AnswerItem,
	step: TipStep,
	known: readonly KnownSkill[],
): StepChange | undefined {
	if (item.action === "keep") return undefined;
	const basis = basisOf(item, step, known);
	if (basis === undefined) return undefined;
	if (item.action === "skip") {
		const covered =
			step.reason === "prerequisite" && basis.skill.level >= step.toLevel;
		return covered ? { action: "skip", reason: basis.reason } : undefined;
	}
	const hours = shortenedHours(step.hours, item.hours);
	return hours === undefined
		? undefined
		: { action: "shorten", hours, reason: basis.reason };
}

/** The user's skill a tip is based on, with the tidied reason, if the reason names it. */
function basisOf(
	item: AnswerItem,
	step: TipStep,
	known: readonly KnownSkill[],
): { skill: KnownSkill; reason: string } | undefined {
	const name = (item.basedOn ?? "").trim().toLowerCase();
	const skill = known.find((k) => k.name.toLowerCase() === name);
	// The step's own skill is already counted in the level the step starts from.
	if (skill === undefined || skill.skillId === step.skillId) return undefined;
	const reason = tidyText(item.reason ?? "", maxTipReasonLength);
	return reason.toLowerCase().includes(skill.name.toLowerCase())
		? { skill, reason }
		: undefined;
}

/** What decides whether a change still fits a step. */
type FitStep = Pick<PathStep, "skillId" | "fromLevel" | "hours"> & {
	readonly status?: StepStatus;
};

/**
 * The changes that still fit once the path was read again, after the AI
 * answered (D43): a change stays for a step still to do, from the same level
 * and with the same hours as the step the AI was asked about.
 */
export function tipsThatStillFit(
	changes: ReadonlyMap<number, StepChange>,
	asked: readonly FitStep[],
	steps: readonly FitStep[],
): ReadonlyMap<number, StepChange> {
	const askedBySkill = new Map(asked.map((step) => [step.skillId, step]));
	const nowBySkill = new Map(steps.map((step) => [step.skillId, step]));
	const kept = new Map<number, StepChange>();
	for (const [skillId, change] of changes) {
		const before = askedBySkill.get(skillId);
		const now = nowBySkill.get(skillId);
		if (before === undefined || now === undefined) continue;
		const same =
			(now.status ?? "todo") === "todo" &&
			now.fromLevel === before.fromLevel &&
			now.hours === before.hours;
		if (same) kept.set(skillId, change);
	}
	return kept;
}

/** A step after the checked changes: its hours, status and tip. */
export type TippedStep<S extends PathStep = PathStep> = Omit<S, "status"> & {
	readonly status: StepStatus;
	readonly tip: StepTip | null;
};

/** A step before tips: a replan can carry it over as done (D26) or in progress (D40). */
type StepBeforeTips = PathStep & {
	readonly status?: "todo" | "in-progress" | "done";
};

/**
 * Applies the checked changes: a shortened step gets its new hours and keeps
 * the planned ones in its tip; a skipped step gets status "skipped" and
 * leaves the total. A done step or one in progress keeps its status, with no
 * tip. The order of the steps does not change.
 */
export function applyPathTips<S extends StepBeforeTips>(
	steps: readonly S[],
	changes: ReadonlyMap<number, StepChange>,
	weeklyHours: number,
): { steps: TippedStep<S>[]; totalHours: number; weeks: number } {
	const tipped = steps.map((step) =>
		applyChange(step, changes.get(step.skillId)),
	);
	const totalHours = tipped.reduce(
		(sum, step) => (step.status === "skipped" ? sum : sum + step.hours),
		0,
	);
	return {
		steps: tipped,
		totalHours,
		weeks: weeksFor(totalHours, weeklyHours),
	};
}

function applyChange<S extends StepBeforeTips>(
	step: S,
	change: StepChange | undefined,
): TippedStep<S> {
	if (step.status === "done" || step.status === "in-progress") {
		return { ...step, status: step.status, tip: null };
	}
	if (change === undefined) return { ...step, status: "todo", tip: null };
	if (change.action === "skip") {
		return {
			...step,
			status: "skipped",
			tip: { action: "skip", reason: change.reason },
		};
	}
	return {
		...step,
		hours: change.hours,
		status: "todo",
		tip: {
			action: "shorten",
			reason: change.reason,
			plannedHours: step.hours,
		},
	};
}
