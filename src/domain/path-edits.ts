import type { SkillGraph } from "./graph.js";
import {
	directDependents,
	type OrderData,
	type PathStep,
	type SavedPath,
	type SettableStatus,
} from "./path.js";
import { markDone, markSkipped, markStatus } from "./progress.js";
import { listNames } from "./text.js";

// Changes the user makes to a saved path, with the screen's buttons or
// through the agent (D28). Both call these functions, so the rules are the
// same with or without AI. They never change the path they are given.

/**
 * Why a change was refused, with a reason that can be shown as it is:
 * - no-step: the path has no step at that position;
 * - bad-position: the place to move a step to is not in the path;
 * - breaks-order: a step would come before a step it needs;
 * - needs-confirmation: allowed only once the user confirms it.
 */
export type Refusal = {
	readonly ok: false;
	readonly kind:
		| "no-step"
		| "bad-position"
		| "breaks-order"
		| "needs-confirmation";
	readonly reason: string;
};

/** The changed path, or why it was not changed. */
export type EditResult<P> = { readonly ok: true; readonly path: P } | Refusal;

/** The skill's name in skills.json. */
export const skillName = (graph: SkillGraph, skillId: number): string =>
	graph.getSkill(skillId)?.name ?? `skill ${skillId}`;

/**
 * A step the user wants for itself, from the goal or added to it, not only
 * as a prerequisite. The AI may never skip these (D21), and the user skips
 * them only after confirming (D28).
 */
export const isGoalStep = (step: Pick<PathStep, "reason">): boolean =>
	step.reason !== "prerequisite";

function noStep(path: Pick<SavedPath, "id">, position: number): Refusal {
	return {
		ok: false,
		kind: "no-step",
		reason: `path ${path.id} has no step ${position}`,
	};
}

/**
 * Moves the step at `position` to position `to`; the steps in between shift
 * by one, and positions stay 1 to n. Refused when a step would end up before
 * a step it needs, by the links buildPath orders by (D9), which also count
 * through skills not in the path. Done and skipped steps count too, so the
 * order always keeps every prerequisite first.
 */
export function moveStep<P extends SavedPath>(
	path: P,
	position: number,
	to: number,
	data: OrderData,
): EditResult<P> {
	const ordered = path.steps.toSorted((a, b) => a.position - b.position);
	const from = ordered.findIndex((step) => step.position === position);
	const moved = ordered[from];
	if (moved === undefined) return noStep(path, position);
	if (!Number.isInteger(to) || to < 1 || to > ordered.length) {
		return {
			ok: false,
			kind: "bad-position",
			reason: `path ${path.id} has steps 1 to ${ordered.length}, so a step cannot move to ${to}`,
		};
	}

	// Only links with the moved step can break: the others keep their order.
	const dependents = directDependents(ordered, data);
	const needs = (later: number, earlier: number) =>
		dependents.get(earlier)?.has(later) ?? false;
	const name = (step: PathStep) => skillName(data.graph, step.skillId);
	const namesOf = (steps: readonly PathStep[]) => listNames(steps.map(name));
	const target = to - 1;
	if (target < from) {
		const passed = ordered.slice(target, from);
		const missing = passed.filter((s) => needs(moved.skillId, s.skillId));
		if (missing.length > 0) {
			return breaksOrder(`${name(moved)} needs ${namesOf(missing)} first`);
		}
	} else {
		const passed = ordered.slice(from + 1, target + 1);
		const waiting = passed.filter((s) => needs(s.skillId, moved.skillId));
		if (waiting.length > 0) {
			const verb = waiting.length === 1 ? "needs" : "need";
			return breaksOrder(`${namesOf(waiting)} ${verb} ${name(moved)} first`);
		}
	}

	const steps = ordered.toSpliced(from, 1).toSpliced(target, 0, moved);
	return {
		ok: true,
		path: { ...path, steps: steps.map((s, i) => ({ ...s, position: i + 1 })) },
	};
}

function breaksOrder(reason: string): Refusal {
	return { ok: false, kind: "breaks-order", reason };
}

/**
 * Skips the step at `position`. A goal step is skipped only when the user
 * confirmed it (D28); prerequisites are skipped at once, as before (D25).
 * `confirmed` must come from the user, never from the AI.
 */
export function skipStep<P extends SavedPath>(
	path: P,
	position: number,
	options: { readonly confirmed: boolean; readonly graph: SkillGraph },
): EditResult<P> {
	const step = path.steps.find((s) => s.position === position);
	if (step === undefined) return noStep(path, position);
	if (isGoalStep(step) && !options.confirmed) {
		return {
			ok: false,
			kind: "needs-confirmation",
			reason: `${skillName(options.graph, step.skillId)} is a goal skill: skip it only after the user confirms`,
		};
	}
	const skipped = markSkipped(path, position);
	return skipped === undefined
		? noStep(path, position)
		: { ok: true, path: skipped };
}

/**
 * Sets the step at `position` to todo, in progress or done, from any status,
 * whatever its tasks say: the status dropdown (D40).
 */
export function setStepStatus<P extends SavedPath>(
	path: P,
	position: number,
	status: SettableStatus,
): EditResult<P> {
	const changed = markStatus(path, position, status);
	return changed === undefined
		? noStep(path, position)
		: { ok: true, path: changed };
}

/** Marks the step at `position` done. Any step can be done, in any order (D25). */
export function completeStep<P extends SavedPath>(
	path: P,
	position: number,
): EditResult<P> {
	const done = markDone(path, position);
	return done === undefined ? noStep(path, position) : { ok: true, path: done };
}
