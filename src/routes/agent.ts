import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
	createNegotiator,
	maxHistory,
	maxReplyLength,
} from "../agent/negotiator.js";
import type { Db } from "../db/client.js";
import { getProfile } from "../db/profiles.js";
import { aiMetaSchema } from "../domain/ai-meta.js";
import type { Dataset } from "../domain/data.js";
import * as field from "../domain/fields.js";
import type { LlmClient } from "../llm/client.js";
import { notFound, notFoundSchema, profileParams } from "./shared.js";

export type AgentRoutesOptions = { db: Db; dataset: Dataset; llm: LlmClient };

/** Same limit as a project goal's description. */
const maxMessageLength = 2000;

const agentBody = z.strictObject({
	message: z.string().trim().min(1).max(maxMessageLength),
	/** The last turns of the chat, oldest first (D30). */
	history: z
		.array(
			z.strictObject({
				role: z.enum(["user", "assistant"]),
				text: z.string().trim().min(1).max(maxReplyLength),
			}),
		)
		.max(maxHistory)
		.default([]),
	/** Goal skills, by id, the user confirmed skipping with the screen's button (D28). */
	confirmedSkips: z.array(field.skillId).max(20).default([]),
});

const agentAnswerSchema = z.strictObject({
	reply: z.string().min(1),
	/** What the agent changed: only tools that returned ok: true (D30). */
	changes: z.array(
		z.strictObject({
			tool: z.enum([
				"moveStep",
				"skipStep",
				"addSkillToGoal",
				"removeSkillFromGoal",
			]),
			skillId: field.skillId,
			skillName: z.string(),
			summary: z.string(),
		}),
	),
	meta: aiMetaSchema,
});

export const agentRoutes: FastifyPluginAsyncZod<AgentRoutesOptions> = async (
	app,
	deps,
) => {
	const negotiate = createNegotiator(deps);

	/** The user's message to the path negotiator, with the last turns of the chat. */
	app.post(
		"/profiles/:id/agent",
		{
			schema: {
				params: profileParams,
				body: agentBody,
				response: { 200: agentAnswerSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			if (getProfile(deps.db, id) === undefined) {
				return reply.code(404).send(notFound(id));
			}
			return negotiate({ profileId: id, ...request.body });
		},
	);
};
