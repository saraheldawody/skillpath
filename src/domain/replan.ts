import type { Estimates } from "./data.js";
import type { SkillGraph } from "./graph.js";
import { type PathStep, type StepStatus, stepHours } from "./path.js";

// When the goal or skills change, the path is built again and the work done
// on the old one carries over (D26). Old and new steps match by skill id.

/** A skill in the diff. */
export type DiffItem = { readonly skillId: number; readonly skillName: string };

/** What a replan changed, for the screen. Each skill is in exactly one list. */
export type PathDiff = {
	/** New skills, not in the old path. */
	readonly added: DiffItem[];
	/** Skills of the old path the new one does not need, with their old status. */
	readonly removed: (DiffItem & { readonly status: StepStatus })[];
	/** Skills in both paths that are still to do, including done ones whose target went up. */
	readonly kept: DiffItem[];
	/** Skills done on the old path that stay done. */
	readonly keptDone: DiffItem[];
};

/** A step of the old path, as saved. */
type OldStep = Pick<PathStep, "skillId" | "toLevel"> & {
	readonly status: StepStatus;
};

/** A new step with the status it starts with. */
export type CarriedStep<S> = S & {
	readonly status: "todo" | "in-progress" | "done";
};

/**
 * Carries the work done on the old path over to the new steps (D26):
 * - a step done before stays done, if it reached the new target level;
 * - if the new target is higher, the step starts where the done work ended,
 *   with only the hours left, and is still to do;
 * - a step in progress stays in progress (D40);
 * - anything else starts as todo, skipped steps included: the new path's
 *   AI tips decide those again.
 * The new steps keep their order. The diff says what was added, removed,
 * kept and kept done.
 */
export function carryProgress<S extends PathStep & { skillName: string }>(
	oldSteps: readonly OldStep[],
	newSteps: readonly S[],
	data: { readonly graph: SkillGraph; readonly estimates: Estimates },
): { steps: CarriedStep<S>[]; diff: PathDiff } {
	const old = new Map(oldSteps.map((step) => [step.skillId, step]));
	const diff: PathDiff = { added: [], removed: [], kept: [], keptDone: [] };

	const steps = newSteps.map((step): CarriedStep<S> => {
		const item = { skillId: step.skillId, skillName: step.skillName };
		const before = old.get(step.skillId);
		if (before === undefined) {
			diff.added.push(item);
			return { ...step, status: "todo" };
		}
		if (before.status === "done" && before.toLevel >= step.toLevel) {
			diff.keptDone.push(item);
			return { ...step, status: "done" };
		}
		diff.kept.push(item);
		if (before.status === "in-progress") {
			return { ...step, status: "in-progress" };
		}
		if (before.status === "done" && before.toLevel > step.fromLevel) {
			const fromLevel = before.toLevel;
			const hours = stepHours(
				step.skillId,
				fromLevel,
				step.toLevel,
				data.estimates,
			);
			return { ...step, fromLevel, hours, status: "todo" };
		}
		return { ...step, status: "todo" };
	});

	const inNewPath = new Set(newSteps.map((step) => step.skillId));
	for (const step of oldSteps) {
		if (inNewPath.has(step.skillId)) continue;
		diff.removed.push({
			skillId: step.skillId,
			skillName:
				data.graph.getSkill(step.skillId)?.name ?? `skill ${step.skillId}`,
			status: step.status,
		});
	}
	return { steps, diff };
}
