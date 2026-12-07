import {
	directDependents,
	type OrderData,
	reach,
	type SavedPath,
} from "./path.js";
import { isGoalStep, skillName } from "./path-edits.js";
import { listNames } from "./text.js";

type Step = SavedPath["steps"][number];

/** Why a step is in the path and why at its place, as data and as two sentences. */
export type StepExplanation = Step & {
	readonly skillName: string;
	/** For a prerequisite: the goal steps that need it, directly or through other steps, in path order. */
	readonly neededFor: string[];
	/** The path steps it needs, which come before it, in path order. */
	readonly needsFirst: string[];
	/** The path steps that need it, which come after it, in path order. */
	readonly unlocks: string[];
	/** Why it is in the path. */
	readonly why: string;
	/** Why it is at this place. */
	readonly whyHere: string;
};

/**
 * Explains the step at `position` by the same links that order the path
 * (D9). Undefined if the path has no step there.
 */
export function explainStep(
	path: Pick<SavedPath, "steps">,
	position: number,
	data: OrderData,
): StepExplanation | undefined {
	const ordered = path.steps.toSorted((a, b) => a.position - b.position);
	const step = ordered.find((s) => s.position === position);
	if (step === undefined) return undefined;

	const dependents = directDependents(ordered, data);
	const namesWhere = (keep: (s: Step) => boolean) =>
		ordered.filter(keep).map((s) => skillName(data.graph, s.skillId));
	const after = dependents.get(step.skillId) ?? new Set<number>();
	const later = reach(step.skillId, (id) => dependents.get(id) ?? []);
	const neededFor = isGoalStep(step)
		? []
		: namesWhere((s) => isGoalStep(s) && later.has(s.skillId));
	const needsFirst = namesWhere(
		(s) => dependents.get(s.skillId)?.has(step.skillId) ?? false,
	);
	const unlocks = namesWhere((s) => after.has(s.skillId));

	const name = skillName(data.graph, step.skillId);
	return {
		...step,
		skillName: name,
		neededFor,
		needsFirst,
		unlocks,
		why: whyInPath(step, name, neededFor),
		whyHere: whyAtPlace(needsFirst, unlocks),
	};
}

function whyInPath(step: Step, name: string, neededFor: string[]): string {
	const levels = `at level ${step.toLevel}, and you are at level ${step.fromLevel}`;
	if (step.reason === "goal") return `Your goal needs ${name} ${levels}.`;
	if (step.reason === "added-by-user") {
		return `You added ${name} to your goal ${levels}.`;
	}
	if (neededFor.length === 0) {
		return `${name} is a prerequisite ${levels}.`;
	}
	const verb = neededFor.length === 1 ? "needs" : "need";
	return `${listNames(neededFor)} ${verb} ${name} first, ${levels}.`;
}

function whyAtPlace(needsFirst: string[], unlocks: string[]): string {
	const afterPart = `after ${listNames(needsFirst)}, which it needs`;
	const verb = unlocks.length === 1 ? "needs" : "need";
	const beforePart = `before ${listNames(unlocks)}, which ${verb} it`;
	if (needsFirst.length > 0 && unlocks.length > 0) {
		return `It comes ${afterPart}, and ${beforePart}.`;
	}
	if (needsFirst.length > 0) return `It comes ${afterPart}.`;
	if (unlocks.length > 0) return `It comes ${beforePart}.`;
	return "No other step has to come before or after it, so it can move anywhere.";
}
