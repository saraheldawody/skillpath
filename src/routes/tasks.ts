import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { lockedTaskSchema, stepTasksSchema } from "../api/schemas.js";
import type { Db } from "../db/client.js";
import { getLatestPath } from "../db/paths.js";
import { getProfile } from "../db/profiles.js";
import { getDoneTaskIds, saveTaskChange } from "../db/tasks.js";
import type { Dataset } from "../domain/data.js";
import type { SavedPath } from "../domain/path.js";
import { changeTask, stepTasks, taskSummary } from "../domain/tasks.js";
import {
	noPathYet,
	notFound,
	notFoundSchema,
	notFoundWith,
	profileId,
} from "./shared.js";

export type TaskRoutesOptions = { db: Db; dataset: Dataset };

/** A step is named by its position in the path, from 1 (D25). */
const stepParams = z.strictObject({
	id: profileId,
	stepId: z.coerce.number().int().positive(),
});

/** Any text: a task id that is not in tasks.json is a 404, not a 400. */
const taskParams = z.strictObject({
	id: profileId,
	taskId: z.string().min(1).max(200),
});

const taskBody = z.strictObject({ done: z.boolean() });

type Step = SavedPath["steps"][number];

/** Tasks per skill (D37): a step's task list, and checking a task, which can change the step's status. */
export const taskRoutes: FastifyPluginAsyncZod<TaskRoutesOptions> = async (
	app,
	{ db, dataset },
) => {
	const tasksById = new Map(dataset.tasks.map((task) => [task.id, task]));

	/** The step's tasks with their statuses, its summary and its status. */
	function forPopup(step: Step, doneIds: ReadonlySet<string>) {
		return {
			position: step.position,
			status: step.status,
			summary: taskSummary(step, dataset.tasks, doneIds),
			tasks: stepTasks(step, dataset.tasks, doneIds).map((task) => ({
				id: task.id,
				description: task.description,
				requiredLevel: task.requiredLevel,
				unlocksLevel: task.unlocksLevel,
				status: task.status,
			})),
		};
	}

	/** The profile's newest path, or the 404 body for a missing profile or path. */
	function latestPath(id: string) {
		if (getProfile(db, id) === undefined) {
			return { ok: false, body: notFound(id) } as const;
		}
		const path = getLatestPath(db, id);
		if (path === undefined) return { ok: false, body: noPathYet(id) } as const;
		return { ok: true, path } as const;
	}

	app.get(
		"/profiles/:id/path/steps/:stepId/tasks",
		{
			schema: {
				params: stepParams,
				response: { 200: stepTasksSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id, stepId } = request.params;
			const found = latestPath(id);
			if (!found.ok) return reply.code(404).send(found.body);
			const step = found.path.steps.find((s) => s.position === stepId);
			if (step === undefined) {
				return reply
					.code(404)
					.send(notFoundWith(`the path has no step ${stepId}`));
			}
			return forPopup(step, getDoneTaskIds(db, id));
		},
	);

	/**
	 * Checks or unchecks a task of the newest path. Answers with the task's
	 * step as the popup shows it, as checking the last task marks the step
	 * done and unchecking one reopens it. Sending the same value again is fine.
	 */
	app.put(
		"/profiles/:id/tasks/:taskId",
		{
			schema: {
				params: taskParams,
				body: taskBody,
				response: {
					200: stepTasksSchema,
					404: notFoundSchema,
					409: lockedTaskSchema,
				},
			},
		},
		async (request, reply) => {
			const { id, taskId } = request.params;
			const { done } = request.body;
			const found = latestPath(id);
			if (!found.ok) return reply.code(404).send(found.body);
			const task = tasksById.get(taskId);
			if (task === undefined) {
				return reply
					.code(404)
					.send(notFoundWith(`task ${taskId} does not exist`));
			}

			const changed = changeTask(
				found.path,
				task,
				dataset.tasks,
				getDoneTaskIds(db, id),
				done,
			);
			if (!changed.ok && changed.kind === "no-step") {
				return reply.code(404).send(notFoundWith(changed.reason));
			}
			if (!changed.ok) {
				return reply.code(409).send({
					statusCode: 409,
					error: "Conflict",
					message: changed.reason,
					kind: "locked",
				});
			}

			const saved = saveTaskChange(
				db,
				{ profileId: id, taskId, done },
				changed.path,
			);
			const step = saved?.steps.find((s) => s.position === changed.position);
			if (step === undefined) return reply.code(404).send(notFound(id));
			return forPopup(step, getDoneTaskIds(db, id));
		},
	);
};
