import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { standupSchema } from "../api/schemas.js";
import type { Db } from "../db/client.js";
import { getLatestPath } from "../db/paths.js";
import { getProfile } from "../db/profiles.js";
import { getDoneTaskIds } from "../db/tasks.js";
import type { Dataset } from "../domain/data.js";
import { buildGraph } from "../domain/graph.js";
import { nextStep } from "../domain/progress.js";
import { currentTask, standupMinutes } from "../domain/standup.js";
import { currentLevel } from "../domain/tasks.js";
import type { LlmClient } from "../llm/client.js";
import { standupTask } from "../llm/standup.js";
import {
	noPathYet,
	notFound,
	notFoundSchema,
	notFoundWith,
	profileParams,
} from "./shared.js";

export type StandupRoutesOptions = { db: Db; dataset: Dataset; llm: LlmClient };

/** Standup mode (D38): one small task for today from the next step. */
export const standupRoutes: FastifyPluginAsyncZod<
	StandupRoutesOptions
> = async (app, { db, dataset, llm }) => {
	const graph = buildGraph(dataset.skills);

	/**
	 * "I have 20 minutes": today's task from the newest path's next step.
	 * Nothing is saved; the user checks the step's task in the task popup
	 * when it is done. A POST, as each call may ask the AI again.
	 */
	app.post(
		"/profiles/:id/standup",
		{
			schema: {
				params: profileParams,
				response: { 200: standupSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			if (getProfile(db, id) === undefined) {
				return reply.code(404).send(notFound(id));
			}
			const path = getLatestPath(db, id);
			if (path === undefined) return reply.code(404).send(noPathYet(id));
			const step = nextStep(path);
			if (step === undefined) {
				return reply
					.code(404)
					.send(
						notFoundWith(
							"every step of the path is done or skipped: there is nothing left for today",
						),
					);
			}

			const doneIds = getDoneTaskIds(db, id);
			const skillName =
				graph.getSkill(step.skillId)?.name ?? `skill ${step.skillId}`;
			const today = await standupTask(
				{
					skillName,
					fromLevel: step.fromLevel,
					toLevel: step.toLevel,
					currentLevel: currentLevel(step, dataset.tasks, doneIds),
				},
				currentTask(step, dataset.tasks, doneIds),
				llm,
			);
			return {
				position: step.position,
				skillName,
				minutes: standupMinutes,
				...today,
			};
		},
	);
};
