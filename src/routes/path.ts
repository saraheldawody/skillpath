import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { getLatestPath, savePath } from "../db/paths.js";
import { getProfile } from "../db/profiles.js";
import type { Dataset } from "../domain/data.js";
import * as field from "../domain/fields.js";
import { computeGap } from "../domain/gap.js";
import { buildGraph, type SkillGraph } from "../domain/graph.js";
import {
	buildPath,
	type SavedPath,
	savedPathSchema,
	stepStatusSchema,
} from "../domain/path.js";
import { applyPathTips } from "../domain/path-tips.js";
import type { Profile } from "../domain/profile.js";
import { carryProgress } from "../domain/replan.js";
import type { LlmClient } from "../llm/client.js";
import { suggestPathTips } from "../llm/path-tips.js";
import {
	notFound,
	notFoundSchema,
	profileParams,
	serverError,
} from "./shared.js";

export type PathRoutesOptions = { db: Db; dataset: Dataset; llm: LlmClient };

/** A saved path as the API sends it: each step also has the skill's name. */
export const pathResponseSchema = savedPathSchema.extend({
	steps: z.array(
		savedPathSchema.shape.steps.element.extend({ skillName: z.string() }),
	),
});

const diffItem = z.strictObject({
	skillId: field.skillId,
	skillName: z.string(),
});

/** A replanned path also says what changed (D26). */
const replannedPathSchema = pathResponseSchema.extend({
	diff: z.strictObject({
		added: z.array(diffItem),
		removed: z.array(diffItem.extend({ status: stepStatusSchema })),
		kept: z.array(diffItem),
		keptDone: z.array(diffItem),
	}),
});

export function withNames(path: SavedPath, graph: SkillGraph) {
	return {
		...path,
		steps: path.steps.map((step) => ({
			...step,
			skillName: graph.getSkill(step.skillId)?.name ?? `skill ${step.skillId}`,
		})),
	};
}

export const pathRoutes: FastifyPluginAsyncZod<PathRoutesOptions> = async (
	app,
	{ db, dataset, llm },
) => {
	const graph = buildGraph(dataset.skills);
	const gapData = { graph, roles: dataset.roles };
	const pathData = {
		graph,
		prereqs: dataset.prereqs,
		estimates: dataset.estimates,
	};

	/**
	 * Builds the profile's path, carries the work done on `previous` over to
	 * it (D26), asks the AI for tips on the steps still to do (D21), and saves
	 * it as the profile's next version (D27). Undefined if the profile is gone.
	 */
	async function planAndSave(
		profile: Profile,
		previous: SavedPath | undefined,
	) {
		const result = buildPath(
			computeGap(profile, gapData),
			pathData,
			profile.weeklyHours,
		);
		if (!result.ok) throw serverError(result.error);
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
		return saved === undefined
			? undefined
			: { path: withNames(saved, graph), diff };
	}

	/** Builds the path from scratch: a new version, every step todo. */
	app.post(
		"/profiles/:id/path",
		{
			schema: {
				params: profileParams,
				response: { 201: pathResponseSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = getProfile(db, id);
			if (profile === undefined) return reply.code(404).send(notFound(id));

			const planned = await planAndSave(profile, undefined);
			if (planned === undefined) return reply.code(404).send(notFound(id));
			return reply
				.code(201)
				.header("location", `/profiles/${id}/path`)
				.send(planned.path);
		},
	);

	/**
	 * Builds the path again after the goal or skills change, keeping the work
	 * done on the newest path, and says what changed (D26). The old version
	 * is kept. Without a path yet, it builds version 1 with every step added.
	 */
	app.post(
		"/profiles/:id/path/replan",
		{
			schema: {
				params: profileParams,
				response: { 201: replannedPathSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = getProfile(db, id);
			if (profile === undefined) return reply.code(404).send(notFound(id));

			const planned = await planAndSave(profile, getLatestPath(db, id));
			if (planned === undefined) return reply.code(404).send(notFound(id));
			return reply
				.code(201)
				.header("location", `/profiles/${id}/path`)
				.send({ ...planned.path, diff: planned.diff });
		},
	);

	app.get(
		"/profiles/:id/path",
		{
			schema: {
				params: profileParams,
				response: { 200: pathResponseSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			if (getProfile(db, id) === undefined) {
				return reply.code(404).send(notFound(id));
			}
			const path = getLatestPath(db, id);
			if (path === undefined) {
				return reply.code(404).send({
					statusCode: 404,
					error: "Not Found",
					message: `profile ${id} has no path yet; POST /profiles/${id}/path builds one`,
				});
			}
			return withNames(path, graph);
		},
	);
};
