import type { Db } from "./db/client.js";
import { getLatestPath, savePath } from "./db/paths.js";
import type { Dataset } from "./domain/data.js";
import { computeGap } from "./domain/gap.js";
import { buildGraph } from "./domain/graph.js";
import { buildPath, type PathError, type SavedPath } from "./domain/path.js";
import { applyPathTips, tipsThatStillFit } from "./domain/path-tips.js";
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
 * Whether the new path keeps the work done on the profile's newest path
 * (D26), or starts over with every step to do.
 */
export type PlanStart = "keep-work" | "start-over";

/**
 * Builds the profile's path, asks the AI for tips on the steps still to do
 * (D21), and saves it as the profile's next version (D27). The newest path
 * is read once the AI has answered, with no wait before the save, so a step
 * changed meanwhile keeps its change (D43). Undefined if the profile is gone.
 */
export type PlanAndSave = (
	profile: Profile,
	start: PlanStart,
) => Promise<PlanResult | undefined>;

/**
 * The same without the AI, so it never waits (D43): the path gets no tips,
 * and steps that tips skipped or shortened come back at their full hours.
 */
export type PlanAndSaveWithoutAi = (
	profile: Profile,
	start: PlanStart,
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

	const build = (profile: Profile) =>
		buildPath(computeGap(profile, gapData), pathData, profile.weeklyHours);

	type Built = Extract<ReturnType<typeof build>, { ok: true }>["path"];

	/** The built steps with the work done on the newest path carried over, before tips. */
	function carry(profile: Profile, built: Built, start: PlanStart) {
		const previous =
			start === "keep-work" ? getLatestPath(db, profile.id) : undefined;
		return carryProgress(previous?.steps ?? [], built.steps, pathData);
	}

	function save(
		profile: Profile,
		{ steps, diff }: ReturnType<typeof carry>,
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

	return { graph, build, carry, save };
}

export function createPlanner(deps: PlannerDeps): PlanAndSave {
	const { graph, build, carry, save } = plannerParts(deps);

	return async (profile, start) => {
		const built = build(profile);
		if (!built.ok) return built;
		const asked = carry(profile, built.path, start).steps.filter(
			(step) => step.status === "todo",
		);
		// The AI suggests changes per step; checkPathTips decides (D21).
		const tips = await suggestPathTips(asked, profile.skills, {
			llm: deps.llm,
			graph,
		});
		// A step may have changed while the AI answered: the newest path is
		// read again, and nothing waits between this read and the save (D43).
		const carried = carry(profile, built.path, start);
		const changes = tipsThatStillFit(tips.changes, asked, carried.steps);
		return save(profile, carried, { ...tips, changes });
	};
}

export function createPlannerWithoutAi(
	deps: Omit<PlannerDeps, "llm">,
): PlanAndSaveWithoutAi {
	const { build, carry, save } = plannerParts(deps);

	return (profile, start) => {
		const built = build(profile);
		if (!built.ok) return built;
		return save(profile, carry(profile, built.path, start), noTips);
	};
}
