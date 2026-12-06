import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Dataset } from "../domain/data.js";
import { goalSkillSuggestionSchema } from "../domain/goal-skills.js";
import { buildGraph } from "../domain/graph.js";
import type { LlmClient } from "../llm/client.js";
import { understandGoal } from "../llm/understand-goal.js";

export type GoalRoutesOptions = { dataset: Dataset; llm: LlmClient };

const understandBody = z.strictObject({
	// Same limit as a project goal's description.
	text: z.string().trim().min(1).max(2000),
});

const understandResponse = z.discriminatedUnion("source", [
	z.strictObject({
		source: z.literal("ai"),
		skills: z.array(goalSkillSuggestionSchema),
	}),
	z.strictObject({
		source: z.literal("fallback"),
		skills: z.array(goalSkillSuggestionSchema),
		message: z.string(),
		roles: z.array(z.strictObject({ id: z.string(), name: z.string() })),
	}),
]);

export const goalRoutes: FastifyPluginAsyncZod<GoalRoutesOptions> = async (
	app,
	{ dataset, llm },
) => {
	const deps = {
		llm,
		graph: buildGraph(dataset.skills),
		skills: dataset.skills,
		roles: dataset.roles,
	};

	/**
	 * Suggests skills for a free-text goal (D19). Nothing is saved: the
	 * screen shows the suggestions, and the user confirms them by saving a
	 * project goal with PUT /profiles/:id/goal.
	 */
	app.post(
		"/goals/understand",
		{
			schema: {
				body: understandBody,
				response: { 200: understandResponse },
			},
		},
		async (request) => understandGoal(request.body.text, deps),
	);
};
