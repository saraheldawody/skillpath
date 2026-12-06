import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { getProfile, saveGapChoice } from "../db/profiles.js";
import type { Dataset } from "../domain/data.js";
import {
	computeGap,
	currentLevels,
	defaultTargetLevel,
	gapItemSchema,
} from "../domain/gap.js";
import { buildGraph } from "../domain/graph.js";
import {
	badRequest,
	notFound,
	notFoundSchema,
	profileId,
	profileParams,
} from "./shared.js";

export type GapRoutesOptions = { db: Db; dataset: Dataset };

const gapSchema = z.strictObject({ items: z.array(gapItemSchema) });

export const gapRoutes: FastifyPluginAsyncZod<GapRoutesOptions> = async (
	app,
	{ db, dataset },
) => {
	const data = { graph: buildGraph(dataset.skills), roles: dataset.roles };

	/**
	 * A skill id from skills.json; unknown ids become a 400 like any other bad input.
	 * The pipe checks the id exists only once it is a positive integer.
	 */
	const knownSkillId = z
		.number()
		.int()
		.positive()
		.pipe(
			z.number().superRefine((id, ctx) => {
				if (!dataset.skillsById.has(id)) {
					ctx.addIssue({
						code: "custom",
						message: `skill ${id} does not exist`,
					});
				}
			}),
		);

	const addBody = z.strictObject({
		skillId: knownSkillId,
		targetLevel: z.number().int().min(1).max(5).default(defaultTargetLevel),
	});
	const removeParams = z.strictObject({
		id: profileId,
		skillId: z.coerce.number().pipe(knownSkillId),
	});

	app.get(
		"/profiles/:id/gap",
		{
			schema: {
				params: profileParams,
				response: { 200: gapSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = getProfile(db, id);
			if (profile === undefined) return reply.code(404).send(notFound(id));
			return { items: computeGap(profile, data) };
		},
	);

	app.post(
		"/profiles/:id/gap/skills",
		{
			schema: {
				params: profileParams,
				body: addBody,
				response: { 200: gapSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const { skillId, targetLevel } = request.body;
			const profile = getProfile(db, id);
			if (profile === undefined) return reply.code(404).send(notFound(id));

			const current = currentLevels(profile.skills, data.graph).get(skillId);
			if (current !== undefined && current >= targetLevel) {
				const name = data.graph.getSkill(skillId)?.name ?? `skill ${skillId}`;
				throw badRequest(
					`you already have ${name} at level ${current}, which meets target level ${targetLevel}`,
				);
			}

			const saved = saveGapChoice(db, id, {
				choice: "add",
				skillId,
				targetLevel,
			});
			if (saved === undefined) return reply.code(404).send(notFound(id));
			return { items: computeGap(saved, data) };
		},
	);

	app.delete(
		"/profiles/:id/gap/skills/:skillId",
		{
			schema: {
				params: removeParams,
				response: { 200: gapSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id, skillId } = request.params;
			const saved = saveGapChoice(db, id, { choice: "remove", skillId });
			if (saved === undefined) return reply.code(404).send(notFound(id));
			return { items: computeGap(saved, data) };
		},
	);
};
