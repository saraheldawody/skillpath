import { z } from "zod";
import type { Estimates, Prereq } from "./data.js";
import { type GapItem, gapItemSchema } from "./gap.js";
import type { SkillGraph } from "./graph.js";
import { goalSchema } from "./profile.js";

export const pathStepSchema = z.strictObject({
	skillId: z.number().int().positive(),
	fromLevel: z.number().int().min(0).max(5),
	toLevel: z.number().int().min(1).max(5),
	hours: z.number().int().positive(),
	reason: gapItemSchema.shape.reason,
});

export const stepStatusSchema = z.enum(["todo", "done", "skipped"]);

/** A path as it is saved: steps get a position and a status, and the plan keeps its goal and weekly hours. */
export const savedPathSchema = z.strictObject({
	id: z.uuid(),
	createdAt: z.iso.datetime(),
	goal: goalSchema,
	weeklyHours: z.number().int().min(1).max(168),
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

/** A path, or the reason none could be built. Never thrown. */
export type PathResult =
	| { ok: true; path: Path }
	| { ok: false; error: string; skillIds: number[] };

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
	const steps: PathStep[] = gap.map((item) => ({
		skillId: item.skillId,
		fromLevel: item.currentLevel,
		toLevel: item.targetLevel,
		hours: Math.ceil(
			(item.targetLevel - item.currentLevel) *
				hoursPerLevel(item.skillId, data.estimates),
		),
		reason: item.reason,
	}));

	const order = orderSteps(steps, data);
	if (!order.ok) return order;

	const totalHours = steps.reduce((sum, step) => sum + step.hours, 0);
	return {
		ok: true,
		path: {
			steps: order.steps,
			totalHours,
			weeks: weeksFor(totalHours, weeklyHours),
		},
	};
}

function orderSteps(
	steps: readonly PathStep[],
	data: PathData,
):
	| { ok: true; steps: PathStep[] }
	| { ok: false; error: string; skillIds: number[] } {
	const prereqsAfter = new Map<number, number[]>();
	for (const p of data.prereqs) {
		prereqsAfter.set(p.before, [
			...(prereqsAfter.get(p.before) ?? []),
			p.after,
		]);
	}
	/** Skills that must come after this one: its children and its prereq pairs. */
	const next = (skillId: number): number[] => [
		...data.graph.children(skillId).map((child) => child.id),
		...(prereqsAfter.get(skillId) ?? []),
	];

	// For each step, the steps that must come after it, found by walking the
	// whole graph so the rules count through skills that are not in the path.
	const inPath = new Set(steps.map((s) => s.skillId));
	const later = new Map<number, Set<number>>();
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

	const waitingFor = new Map(steps.map((s) => [s.skillId, 0]));
	for (const ids of later.values()) {
		for (const id of ids) waitingFor.set(id, (waitingFor.get(id) ?? 0) + 1);
	}

	const gapOrder = new Map(steps.map((s, i) => [s.skillId, i]));
	const before = (a: PathStep, b: PathStep): number =>
		Number(b.reason === "prerequisite") - Number(a.reason === "prerequisite") ||
		a.hours - b.hours ||
		(gapOrder.get(a.skillId) ?? 0) - (gapOrder.get(b.skillId) ?? 0);

	const free = steps.filter((s) => waitingFor.get(s.skillId) === 0);
	const bySkill = new Map(steps.map((s) => [s.skillId, s]));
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

	if (ordered.length < steps.length) {
		const stuck = steps.filter((s) => !ordered.includes(s));
		const names = stuck.map(
			(s) => data.graph.getSkill(s.skillId)?.name ?? `skill ${s.skillId}`,
		);
		return {
			ok: false,
			error: `the data files have a cycle, so these skills cannot be put in order: ${names.join(", ")}`,
			skillIds: stuck.map((s) => s.skillId),
		};
	}
	return { ok: true, steps: ordered };
}
