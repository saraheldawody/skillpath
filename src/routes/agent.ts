import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { createNegotiator } from "../agent/negotiator.js";
import { agentAnswerSchema, agentMessageSchema } from "../api/schemas.js";
import type { Db } from "../db/client.js";
import { getProfile } from "../db/profiles.js";
import type { Dataset } from "../domain/data.js";
import type { LlmClient } from "../llm/client.js";
import { notFound, notFoundSchema, profileParams } from "./shared.js";

export type AgentRoutesOptions = { db: Db; dataset: Dataset; llm: LlmClient };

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
				body: agentMessageSchema,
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
