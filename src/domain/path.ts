import { z } from "zod";
import { aiMetaSchema } from "./ai-meta.js";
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

/**
 * Where the user is with a step. "in-progress" is set by hand or by the
 * step's first checked task (D40). The database checks path steps against
 * the same list.
 */
export const stepStatuses = ["todo", "in-progress", "done", "skipped"] as const;

export const stepStatusSchema = z.enum(stepStatuses);

/**
 * The statuses the user picks by hand in the status dropdown (D40). Skipping
 * has its own rules, as a goal step needs the user to confirm (D28).
 */
export const settableStatuses = [
	"todo",
	"in-progress",
	"done",
] as const satisfies readonly StepStatus[];

export type SettableStatus = (typeof settableStatuses)[number];

/** What an AI tip can do to a step (D21). The database checks tips against the same list. */
export const tipActions = ["shorten", "skip"] as const;

/**
 * An AI tip that changed a step, saved with it (D22). A shortened step keeps
 * the hours it was planned with; a skipped step is saved with status "skipped".
 */
export const stepTipSchema = z.discriminatedUnion("action", [
	z.strictObject({
		action: z.literal("shorten"),
		reason: z.string().min(1),
		plannedHours: z.number().int().positive(),
	}),
	z.strictObject({ action: z.literal("skip"), reason: z.string().min(1) }),
]);

/**
 * A path as it is saved: steps get a position, a status and any AI tip, and
 * the plan keeps its goal and weekly hours. meta says how the AI tips were
 * made (D24); a path built without asking the AI has none.
 */
export const savedPathSchema = z.strictObject({
	id: z.uuid(),
	/** 1 for a profile's first path, then one more for each rebuild or replan (D27). */
	version: z.number().int().positive(),
	createdAt: z.iso.datetime(),
	goal: goalSchema,
	weeklyHours: field.weeklyHours,
	totalHours: z.number().int().min(0),
	weeks: z.number().int().min(0),
	steps: z.array(
		pathStepSchema.extend({
			position: z.number().int().min(1),
			status: stepStatusSchema,
			tip: stepTipSchema.nullable(),
		}),
	),
	meta: aiMetaSchema.optional(),
});

export type PathStep = z.infer<typeof pathStepSchema>;
export type StepStatus = z.infer<typeof stepStatusSchema>;
export type StepTip = z.infer<typeof stepTipSchema>;
export type SavedPath = z.infer<typeof savedPathSchema>;

/** A step as buildPath plans it: the saved fields, plus what explains its place in the order. */
export type PlannedStep = Readonly<
	PathStep & {
		skillName: string;
		/** Its own importance, raised to that of every step that depends on it (D11). */
		importance: number;
		/** Names of the steps that directly depend on this one, A to Z. */
		unlocks: readonly string[];
	}
>;

export type Path = { steps: PlannedStep[]; totalHours: number; weeks: number };

/** Why no path could be built: the data files have a cycle among these skills. */
export type PathError = { ok: false; error: string; skillIds: number[] };

/**
 * A path, or the reason none could be built. A cycle in the data is returned
 * here, not thrown; buildPath only throws for weekly hours below 1.
 */
export type PathResult = { ok: true; path: Path } | PathError;

/** What buildPath needs from the data files. */
export type PathData = {
	graph: SkillGraph;
	prereqs: readonly Prereq[];
	estimates: Estimates;
};

/** What the order rules need from the data files: parent links and prereq pairs. */
export type OrderData = Pick<PathData, "graph" | "prereqs">;

/** A step before its importance and unlocks are known. */
type DraftStep = Omit<PlannedStep, "importance" | "unlocks">;

/** For each step's skill id, the skill ids of the path steps that directly depend on it. */
export type Dependents = ReadonlyMap<number, ReadonlySet<number>>;

/** Added to a step's own importance when the user wants the skill itself, not only as a prerequisite. */
const wantedBonus = 5;

const noIds: ReadonlySet<number> = new Set();

/** Name order A to Z. Fixed to English, so it does not change with the machine's locale. */
const byName = new Intl.Collator("en").compare;

export function hoursPerLevel(skillId: number, estimates: Estimates): number {
	const override = estimates.overrides.find((o) => o.skillId === skillId);
	return override?.hoursPerLevel ?? estimates.defaultHoursPerLevel;
}

/** Hours to climb from one level to another: levels x hours per level, rounded up. */
export function stepHours(
	skillId: number,
	fromLevel: number,
	toLevel: number,
	estimates: Estimates,
): number {
	return Math.ceil((toLevel - fromLevel) * hoursPerLevel(skillId, estimates));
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
 * A step's own importance: its target level, plus 5 when the user wants the
 * skill itself (a goal or added skill). A prerequisite step gets no bonus.
 */
export function ownImportance(
	step: Pick<PathStep, "toLevel" | "reason">,
): number {
	return step.toLevel + (step.reason === "prerequisite" ? 0 : wantedBonus);
}

/**
 * Turns the gap into ordered steps with hours and totals.
 *
 * Order (Kahn's topological sort): a parent comes before its child, and A
 * comes before B for every prereq pair. The rules also count through skills
 * that are not in the path: with Linux -> Docker -> Kubernetes, Linux comes
 * before Kubernetes even if the user already knows Docker.
 *
 * When several steps are ready (D11): higher importance first, then fewer
 * hours, then name A to Z. A step's importance is the highest own importance
 * of itself and every step that depends on it, so Docker inherits the
 * importance of the Kubernetes goal it leads to.
 *
 * A cycle in the data returns { ok: false } naming the skills it could not order.
 */
export function buildPath(
	gap: readonly GapItem[],
	data: PathData,
	weeklyHours: number,
): PathResult {
	const steps = gap.map((item) => toStep(item, data.estimates));
	const dependents = directDependents(steps, data);
	const { ordered, stuck } = kahnSort(
		planSteps(steps, dependents),
		dependents,
		compareReadySteps,
	);
	if (stuck.length > 0) return cycleError(stuck);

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
function toStep(item: GapItem, estimates: Estimates): DraftStep {
	return {
		skillId: item.skillId,
		skillName: item.skillName,
		fromLevel: item.currentLevel,
		toLevel: item.targetLevel,
		hours: stepHours(
			item.skillId,
			item.currentLevel,
			item.targetLevel,
			estimates,
		),
		reason: item.reason,
	};
}

/** The skills that must come right after a skill: its children, and the after side of its prereq pairs. */
function nextSkills(data: OrderData): (skillId: number) => number[] {
	const prereqsAfter = new Map<number, number[]>();
	for (const p of data.prereqs) {
		prereqsAfter.set(p.before, [
			...(prereqsAfter.get(p.before) ?? []),
			p.after,
		]);
	}
	return (skillId) => [
		...data.graph.children(skillId).map((child) => child.id),
		...(prereqsAfter.get(skillId) ?? []),
	];
}

/**
 * For each step, the nearest path steps along parent -> child links and prereq
 * pairs. The walk goes on through skills that are not in the path: with
 * Linux -> Docker -> Kubernetes and Docker already known, Kubernetes depends
 * directly on Linux. Moving a step (D28) checks the same links.
 */
export function directDependents(
	steps: readonly { readonly skillId: number }[],
	data: OrderData,
): Dependents {
	const next = nextSkills(data);
	const inPath = new Set(steps.map((s) => s.skillId));
	const isInPath = (id: number) => inPath.has(id);
	const nearestSteps = (skillId: number): ReadonlySet<number> =>
		new Set([...reach(skillId, next, (id) => !isInPath(id))].filter(isInPath));
	return new Map(steps.map((s) => [s.skillId, nearestSteps(s.skillId)]));
}

/**
 * The ids reachable from `from` along `next`, each once, so a cycle ends the
 * walk. It goes on past an id only when `walkPast` says so.
 */
export function reach(
	from: number,
	next: (id: number) => Iterable<number>,
	walkPast: (id: number) => boolean = () => true,
): ReadonlySet<number> {
	const seen = new Set<number>();
	const stack = [...next(from)];
	for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
		if (seen.has(id)) continue;
		seen.add(id);
		if (walkPast(id)) stack.push(...next(id));
	}
	return seen;
}

/** Adds each step's importance and the names of the steps it unlocks, once, before the sort. */
function planSteps(
	steps: readonly DraftStep[],
	dependents: Dependents,
): PlannedStep[] {
	const bySkill = new Map(steps.map((s) => [s.skillId, s]));
	const stepsFor = (ids: Iterable<number>): DraftStep[] =>
		[...ids].flatMap((id) => bySkill.get(id) ?? []);
	const directly = (id: number) => dependents.get(id) ?? noIds;

	return steps.map((step) => ({
		...step,
		importance: Math.max(
			ownImportance(step),
			...stepsFor(reach(step.skillId, directly)).map(ownImportance),
		),
		unlocks: stepsFor(directly(step.skillId))
			.map((s) => s.skillName)
			.toSorted(byName),
	}));
}

/** Among ready steps: more important first, then fewer hours, then name A to Z (D11). */
const compareReadySteps = (
	a: Pick<PlannedStep, "importance" | "hours" | "skillName">,
	b: Pick<PlannedStep, "importance" | "hours" | "skillName">,
): number =>
	b.importance - a.importance ||
	a.hours - b.hours ||
	byName(a.skillName, b.skillName);

/**
 * Kahn's topological sort. A step is ready once every step it depends on is
 * placed, and `compare` picks among the ready steps. Steps in a cycle, and
 * steps that wait on one, never become ready and come back as `stuck`.
 */
function kahnSort(
	steps: readonly PlannedStep[],
	dependents: Dependents,
	compare: (a: PlannedStep, b: PlannedStep) => number,
): { ordered: PlannedStep[]; stuck: PlannedStep[] } {
	const waitingFor = new Map(steps.map((s) => [s.skillId, 0]));
	for (const ids of dependents.values()) {
		for (const id of ids) waitingFor.set(id, (waitingFor.get(id) ?? 0) + 1);
	}

	const bySkill = new Map(steps.map((s) => [s.skillId, s]));
	const ready = steps.filter((s) => waitingFor.get(s.skillId) === 0);
	const ordered: PlannedStep[] = [];
	while (ready.length > 0) {
		ready.sort(compare);
		const step = ready.shift();
		if (step === undefined) break;
		ordered.push(step);
		for (const id of dependents.get(step.skillId) ?? noIds) {
			const left = (waitingFor.get(id) ?? 0) - 1;
			waitingFor.set(id, left);
			const unlocked = bySkill.get(id);
			if (left === 0 && unlocked !== undefined) ready.push(unlocked);
		}
	}

	const placed = new Set(ordered);
	return { ordered, stuck: steps.filter((s) => !placed.has(s)) };
}

function cycleError(stuck: readonly PlannedStep[]): PathError {
	return {
		ok: false,
		error: `the data files have a cycle, so these skills cannot be put in order: ${stuck.map((s) => s.skillName).join(", ")}`,
		skillIds: stuck.map((s) => s.skillId),
	};
}
