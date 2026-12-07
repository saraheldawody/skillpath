import { computeGap } from "../../src/domain/gap.js";
import { buildGraph } from "../../src/domain/graph.js";
import { buildPath, type SavedPath } from "../../src/domain/path.js";
import type { Goal, ProfileSkill } from "../../src/domain/profile.js";
import { loadDataset } from "../../src/load-data.js";

// Saved paths built from the real data, for the domain tests.

export const dataset = loadDataset();
export const graph = buildGraph(dataset.skills);
export const orderData = { graph, prereqs: dataset.prereqs };

/** A saved path built from the real data, every step todo. */
export function savedPathFor(
	goal: Goal,
	skills: readonly ProfileSkill[] = [],
): SavedPath {
	const gap = computeGap(
		{ skills: [...skills], goal, gapChoices: [] },
		{ graph, roles: dataset.roles },
	);
	const built = buildPath(
		gap,
		{ graph, prereqs: dataset.prereqs, estimates: dataset.estimates },
		10,
	);
	if (!built.ok) throw new Error(built.error);
	return {
		id: "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60",
		version: 1,
		createdAt: "2026-12-07T10:00:00.000Z",
		goal,
		weeklyHours: 10,
		totalHours: built.path.totalHours,
		weeks: built.path.weeks,
		steps: built.path.steps.map((step, i) => ({
			skillId: step.skillId,
			fromLevel: step.fromLevel,
			toLevel: step.toLevel,
			hours: step.hours,
			reason: step.reason,
			position: i + 1,
			status: "todo",
			tip: null,
		})),
	};
}

/** The step names in position order. */
export const namesOf = (path: Pick<SavedPath, "steps">) =>
	path.steps
		.toSorted((a, b) => a.position - b.position)
		.map((s) => graph.getSkill(s.skillId)?.name);

/** Freezes every object and array in the value, so any change to it throws. */
export function deepFreeze<T>(value: T): T {
	if (typeof value === "object" && value !== null) {
		for (const inner of Object.values(value)) deepFreeze(inner);
		Object.freeze(value);
	}
	return value;
}
