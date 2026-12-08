import type { Db } from "./db/client.js";
import { savePath } from "./db/paths.js";
import type { Dataset } from "./domain/data.js";
import { computeGap } from "./domain/gap.js";
import { buildGraph } from "./domain/graph.js";
import { buildPath, type PathError, type SavedPath } from "./domain/path.js";
import { applyPathTips } from "./domain/path-tips.js";
import type { Profile } from "./domain/profile.js";
import { carryProgress, type PathDiff } from "./domain/replan.js";
import type { LlmClient } from "./llm/client.js";
import { type PathTipsOutcome, suggestPathTips } from "./llm/path-tips.js";

// Building and saving a profile's path, for the path routes and the agent's
// gap tools (D29), so both plan the same way.

export type PlannerDeps = { db: Db; dataset: Dataset; llm: LlmClient };

/** The saved path and what changed from the previous one, or the data error that stopped the build. */
export type PlanResult =
	| { readonly ok: true; readonly path: SavedPath; readonly diff: PathDiff }
	| PathError;

/**
 * Builds the profile's path, carries the work done on `previous` over to it
 * (D26), asks the AI for tips on the steps still to do (D21), and saves it as
 * the profile's next version (D27). Without `previous` it starts over.
 * Undefined if the profile is gone.
 */
export type PlanAndSave = (
	profile: Profile,
	previous: SavedPath | undefined,
) => Promise<PlanResult | undefined>;

/**
 * The same without the AI, so it never waits (D43): the path gets no tips,
 * and steps that tips skipped or shortened come back at their full hours.
 */
export type PlanAndSaveWithoutAi = (
	profile: Profile,
	previous: SavedPath | undefined,
) => PlanResult | undefined;

const noTips: PathTipsOutcome = { changes: new Map() };

/** The planner's steps that need no AI: build, carry the work done over, save. */
function plannerParts({ db, dataset }: Omit<PlannerDeps, "llm">) {
	const graph = buildGraph(dataset.skills);
	const gapData = { graph, roles: dataset.roles };
	const pathData = {
		graph,
		prereqs: dataset.prereqs,
		estimates: dataset.estimates,
	};

	/** The new steps with the work done on `previous` carried over, before tips. */
	function draft(profile: Profile, previous: SavedPath | undefined) {
		const result = buildPath(
			computeGap(profile, gapData),
			pathData,
			profile.weeklyHours,
		);
		if (!result.ok) return result;
		const carried = carryProgress(
			previous?.steps ?? [],
			result.path.steps,
			pathData,
		);
		return { ok: true as const, ...carried };
	}

	type Draft = Extract<ReturnType<typeof draft>, { ok: true }>;

	function save(
		profile: Profile,
		{ steps, diff }: Draft,
		tips: PathTipsOutcome,
	): PlanResult | undefined {
		const saved = savePath(db, profile.id, {
			goal: profile.goal,
			weeklyHours: profile.weeklyHours,
			path: applyPathTips(steps, tips.changes, profile.weeklyHours),
			...(tips.meta === undefined ? {} : { meta: tips.meta }),
		});
		return saved === undefined ? undefined : { ok: true, path: saved, diff };
	}

	return { graph, draft, save };
}

export function createPlanner(deps: PlannerDeps): PlanAndSave {
	const { graph, draft, save } = plannerParts(deps);

	return async (profile, previous) => {
		const drafted = draft(profile, previous);
		if (!drafted.ok) return drafted;
		// The AI suggests changes per step; checkPathTips decides (D21).
		const tips = await suggestPathTips(
			drafted.steps.filter((step) => step.status === "todo"),
			profile.skills,
			{ llm: deps.llm, graph },
		);
		return save(profile, drafted, tips);
	};
}

export function createPlannerWithoutAi(
	deps: Omit<PlannerDeps, "llm">,
): PlanAndSaveWithoutAi {
	const { draft, save } = plannerParts(deps);

	return (profile, previous) => {
		const drafted = draft(profile, previous);
		return drafted.ok ? save(profile, drafted, noTips) : drafted;
	};
}
