import { z } from "zod";
import type { Estimates, Prereq } from "./data.js";
import * as field from "./fields.js";
import { type GapItem, gapItemSchema } from "./gap.js";
import type { SkillGraph } from "./graph.js";
import { goalSchema } from "./profile.js";

export const pathStepSchema = z.strictObject({
	skillId: field.skillId,
	fromLevel: field.currentLevel,
	toLevel: field.level,
	hours: z.number().int().positive(),
	reason: gapItemSchema.shape.reason,
});

/** Where the user is with a step. The database checks path steps against the same list. */
export const stepStatuses = ["todo", "done", "skipped"] as const;

export const stepStatusSchema = z.enum(stepStatuses);

/** A path as it is saved: steps get a position and a status, and the plan keeps its goal and weekly hours. */
export const savedPathSchema = z.strictObject({
	id: z.uuid(),
	createdAt: z.iso.datetime(),
	goal: goalSchema,
	weeklyHours: field.weeklyHours,
	totalHours: z.number().int().min(0),
	weeks: z.number().int().min(0),
	steps: z.array(
		pathStepSchema.extend({
			position: z.number().int().min(1),
			status: stepStatusSchema,
		}),
	),
});

export type PathStep = z.infer<typeof pathStepSchema>;
export type StepStatus = z.infer<typeof stepStatusSchema>;
export type SavedPath = z.infer<typeof savedPathSchema>;
export type Path = { steps: PathStep[]; totalHours: number; weeks: number };

/** Why no path could be built: the data files have a cycle among these skills. */
export type PathError = { ok: false; error: string; skillIds: number[] };

/**
 * A path, or the reason none could be built. A cycle in the data is returned
 * here, not thrown; buildPath only throws for weekly hours below 1.
 */
export type PathResult = { ok: true; path: Path } | PathError;

/** For each step's skill id, the skill ids of the steps that must come after it. */
type MustComeAfter = ReadonlyMap<number, ReadonlySet<number>>;

/** What buildPath needs from the data files. */
export type PathData = {
	graph: SkillGraph;
	prereqs: readonly Prereq[];
	estimates: Estimates;
};

export function hoursPerLevel(skillId: number, estimates: Estimates): number {
	const override = estimates.overrides.find((o) => o.skillId === skillId);
	return override?.hoursPerLevel ?? estimates.defaultHoursPerLevel;
}

/** Weeks at this many hours a week, rounded up: 45 hours at 10 a week is 5 weeks. */
export function weeksFor(totalHours: number, weeklyHours: number): number {
	if (!Number.isInteger(weeklyHours) || weeklyHours < 1) {
		throw new RangeError(
			`weekly hours must be a whole number of at least 1, got ${weeklyHours}`,
		);
	}
	return Math.ceil(totalHours / weeklyHours);
}

/**
 * Turns the gap into ordered steps with hours and totals.
 *
 * Order (Kahn's topological sort): a parent comes before its child, and A
 * comes before B for every prereq pair. The rules also count through skills
 * that are not in the path: with Linux -> Docker -> Kubernetes, Linux comes
 * before Kubernetes even if the user already knows Docker. When several steps
 * are free, prerequisite steps go first, then shorter steps, then gap order.
 *
 * A cycle in the data returns { ok: false } naming the skills it could not order.
 */
export function buildPath(
	gap: readonly GapItem[],
	data: PathData,
	weeklyHours: number,
): PathResult {
	const steps = gap.map((item) => toStep(item, data.estimates));
	const { ordered, stuck } = kahnSort(
		steps,
		mustComeAfter(steps, data),
		freeStepOrder(steps),
	);
	if (stuck.length > 0) return cycleError(stuck, data.graph);

	const totalHours = steps.reduce((sum, step) => sum + step.hours, 0);
	return {
		ok: true,
		path: {
			steps: ordered,
			totalHours,
			weeks: weeksFor(totalHours, weeklyHours),
		},
	};
}

/** A gap item as a step: hours = levels to climb x hours per level. */
function toStep(item: GapItem, estimates: Estimates): PathStep {
	return {
		skillId: item.skillId,
		fromLevel: item.currentLevel,
		toLevel: item.targetLevel,
		hours: Math.ceil(
			(item.targetLevel - item.currentLevel) *
				hoursPerLevel(item.skillId, estimates),
		),
		reason: item.reason,
	};
}

/**
 * For each step, the steps that must come after it: its children and its
 * prereq pairs, then theirs, and so on. The walk goes through the whole graph,
 * so the rules count through skills that are not in the path.
 */
function mustComeAfter(
	steps: readonly PathStep[],
	data: PathData,
): MustComeAfter {
	const prereqsAfter = new Map<number, number[]>();
	for (const p of data.prereqs) {
		const after = prereqsAfter.get(p.before) ?? [];
		after.push(p.after);
		prereqsAfter.set(p.before, after);
	}
	const next = (skillId: number): number[] => [
		...data.graph.children(skillId).map((child) => child.id),
		...(prereqsAfter.get(skillId) ?? []),
	];

	const inPath = new Set(steps.map((s) => s.skillId));
	const later = new Map<number, ReadonlySet<number>>();
	for (const step of steps) {
		const found = new Set<number>();
		const seen = new Set<number>();
		const stack = next(step.skillId);
		for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
			if (seen.has(id)) continue;
			seen.add(id);
			if (inPath.has(id)) found.add(id);
			stack.push(...next(id));
		}
		later.set(step.skillId, found);
	}
	return later;
}

/** When several steps are free: prerequisite steps first, then shorter steps, then the gap's order. */
function freeStepOrder(
	steps: readonly PathStep[],
): (a: PathStep, b: PathStep) => number {
	const gapOrder = new Map(steps.map((s, i) => [s.skillId, i]));
	return (a, b) =>
		Number(b.reason === "prerequisite") - Number(a.reason === "prerequisite") ||
		a.hours - b.hours ||
		(gapOrder.get(a.skillId) ?? 0) - (gapOrder.get(b.skillId) ?? 0);
}

/**
 * Kahn's topological sort. A step is free once every step it waits for is
 * placed, and `before` picks among the free steps. Steps in a cycle, and steps
 * that wait on one, never become free and come back as `stuck`.
 */
function kahnSort(
	steps: readonly PathStep[],
	later: MustComeAfter,
	before: (a: PathStep, b: PathStep) => number,
): { ordered: PathStep[]; stuck: PathStep[] } {
	const waitingFor = new Map(steps.map((s) => [s.skillId, 0]));
	for (const ids of later.values()) {
		for (const id of ids) waitingFor.set(id, (waitingFor.get(id) ?? 0) + 1);
	}

	const bySkill = new Map(steps.map((s) => [s.skillId, s]));
	const free = steps.filter((s) => waitingFor.get(s.skillId) === 0);
	const ordered: PathStep[] = [];
	while (free.length > 0) {
		free.sort(before);
		const step = free.shift();
		if (step === undefined) break;
		ordered.push(step);
		for (const id of later.get(step.skillId) ?? []) {
			const left = (waitingFor.get(id) ?? 0) - 1;
			waitingFor.set(id, left);
			const unlocked = bySkill.get(id);
			if (left === 0 && unlocked !== undefined) free.push(unlocked);
		}
	}

	const placed = new Set(ordered);
	return { ordered, stuck: steps.filter((s) => !placed.has(s)) };
}

function cycleError(stuck: readonly PathStep[], graph: SkillGraph): PathError {
	const names = stuck.map(
		(s) => graph.getSkill(s.skillId)?.name ?? `skill ${s.skillId}`,
	);
	return {
		ok: false,
		error: `the data files have a cycle, so these skills cannot be put in order: ${names.join(", ")}`,
		skillIds: stuck.map((s) => s.skillId),
	};
}
