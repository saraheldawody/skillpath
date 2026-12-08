import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { createNegotiator } from "../agent/negotiator.js";
import {
	agentAnswerSchema,
	agentMessageSchema,
	coachBusySchema,
	coachChatSchema,
} from "../api/schemas.js";
import { clearChat, getChat, saveExchange } from "../db/chat.js";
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
	const { db } = deps;
	/** Profiles whose coach is answering now: one answer at a time each (D43). */
	const answering = new Set<string>();
	const busy = {
		statusCode: 409,
		error: "Conflict",
		message:
			"the coach is still answering your last message: wait for its answer, then send again",
		kind: "busy",
	} as const;

	/**
	 * The user's message to the path negotiator. The server reads the earlier
	 * turns from the saved chat, and saves the message and the answer together
	 * once the agent has answered (D36). While it answers, another message
	 * for the same profile gets a 409 (D43).
	 */
	app.post(
		"/profiles/:id/agent",
		{
			schema: {
				params: profileParams,
				body: agentMessageSchema,
				response: {
					200: agentAnswerSchema,
					404: notFoundSchema,
					409: coachBusySchema,
				},
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			if (getProfile(db, id) === undefined) {
				return reply.code(404).send(notFound(id));
			}
			if (answering.has(id)) return reply.code(409).send(busy);
			answering.add(id);
			try {
				const { message, confirmedSkips } = request.body;
				const answer = await negotiate({
					profileId: id,
					message,
					history: getChat(db, id).turns,
					confirmedSkips,
				});
				saveExchange(db, id, message, answer);
				return answer;
			} finally {
				answering.delete(id);
			}
		},
	);

	/** The saved chat for the page: the newest turns, oldest first (D36). */
	app.get(
		"/profiles/:id/agent/messages",
		{
			schema: {
				params: profileParams,
				response: { 200: coachChatSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			if (getProfile(db, id) === undefined) {
				return reply.code(404).send(notFound(id));
			}
			return getChat(db, id);
		},
	);

	/** Deletes the whole chat; answers with the chat, now empty (D36). */
	app.delete(
		"/profiles/:id/agent/messages",
		{
			schema: {
				params: profileParams,
				response: { 200: coachChatSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			if (getProfile(db, id) === undefined) {
				return reply.code(404).send(notFound(id));
			}
			clearChat(db, id);
			return getChat(db, id);
		},
	);
};
