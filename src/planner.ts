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
import { suggestPathTips } from "./llm/path-tips.js";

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

export function createPlanner({ db, dataset, llm }: PlannerDeps): PlanAndSave {
	const graph = buildGraph(dataset.skills);
	const gapData = { graph, roles: dataset.roles };
	const pathData = {
		graph,
		prereqs: dataset.prereqs,
		estimates: dataset.estimates,
	};

	return async (profile, previous) => {
		const result = buildPath(
			computeGap(profile, gapData),
			pathData,
			profile.weeklyHours,
		);
		if (!result.ok) return result;
		const { steps, diff } = carryProgress(
			previous?.steps ?? [],
			result.path.steps,
			pathData,
		);

		// The AI suggests changes per step; checkPathTips decides (D21).
		const { changes, meta } = await suggestPathTips(
			steps.filter((step) => step.status === "todo"),
			profile.skills,
			{ llm, graph },
		);
		const saved = savePath(db, profile.id, {
			goal: profile.goal,
			weeklyHours: profile.weeklyHours,
			path: applyPathTips(steps, changes, profile.weeklyHours),
			...(meta === undefined ? {} : { meta }),
		});
		return saved === undefined ? undefined : { ok: true, path: saved, diff };
	};
}
