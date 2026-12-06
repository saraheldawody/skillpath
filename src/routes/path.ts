import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { getLatestPath, savePath } from "../db/paths.js";
import { getProfile } from "../db/profiles.js";
import type { Dataset } from "../domain/data.js";
import { computeGap } from "../domain/gap.js";
import { buildGraph, type SkillGraph } from "../domain/graph.js";
import { buildPath, type SavedPath, savedPathSchema } from "../domain/path.js";
import { applyPathTips } from "../domain/path-tips.js";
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
const pathResponseSchema = savedPathSchema.extend({
	steps: z.array(
		savedPathSchema.shape.steps.element.extend({ skillName: z.string() }),
	),
});

/** A newly built path also says how its AI tips were made (D21). */
const builtPathResponseSchema = pathResponseSchema.extend({
	tips: z.discriminatedUnion("source", [
		z.strictObject({ source: z.literal("ai") }),
		z.strictObject({ source: z.literal("none") }),
		z.strictObject({ source: z.literal("fallback"), message: z.string() }),
	]),
});

function withNames(path: SavedPath, graph: SkillGraph) {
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

	app.post(
		"/profiles/:id/path",
		{
			schema: {
				params: profileParams,
				response: { 201: builtPathResponseSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = getProfile(db, id);
			if (profile === undefined) return reply.code(404).send(notFound(id));

			const result = buildPath(
				computeGap(profile, gapData),
				pathData,
				profile.weeklyHours,
			);
			if (!result.ok) throw serverError(result.error);

			// The AI suggests changes per step; checkPathTips decides (D21).
			const { tips, changes } = await suggestPathTips(
				result.path.steps,
				profile.skills,
				{ llm, graph },
			);
			const saved = savePath(db, id, {
				goal: profile.goal,
				weeklyHours: profile.weeklyHours,
				path: applyPathTips(result.path.steps, changes, profile.weeklyHours),
			});
			if (saved === undefined) return reply.code(404).send(notFound(id));
			return reply
				.code(201)
				.header("location", `/profiles/${id}/path`)
				.send({ ...withNames(saved, graph), tips });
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
