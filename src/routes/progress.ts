import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { getPath, saveStepStatuses } from "../db/paths.js";
import type { Dataset } from "../domain/data.js";
import { buildGraph } from "../domain/graph.js";
import type { SavedPath } from "../domain/path.js";
import {
	markDone,
	markSkipped,
	nextStep,
	summary,
} from "../domain/progress.js";
import { pathResponseSchema, withNames } from "./path.js";
import { notFoundSchema, notFoundWith, pathId } from "./shared.js";

export type ProgressRoutesOptions = { db: Db; dataset: Dataset };

const pathParams = z.strictObject({ id: pathId });
/** A step is named by its position in the path, from 1 (D25). */
const stepParams = z.strictObject({
	id: pathId,
	stepId: z.coerce.number().int().positive(),
});

const progressSchema = z.strictObject({
	/** The step to work on; null when the path is finished. */
	next: pathResponseSchema.shape.steps.element.nullable(),
	summary: z.strictObject({
		percentDone: z.number().int().min(0).max(100),
		hoursLeft: z.number().int().min(0),
		weeksLeft: z.number().int().min(0),
	}),
});

/** After a step is marked: the path as stored, with its next step and summary. */
const markedPathSchema = pathResponseSchema.extend(progressSchema.shape);

const markers = { done: markDone, skip: markSkipped } as const;

export const progressRoutes: FastifyPluginAsyncZod<
	ProgressRoutesOptions
> = async (app, { db, dataset }) => {
	const graph = buildGraph(dataset.skills);

	const pathNotFound = (id: string) =>
		notFoundWith(`path ${id} does not exist`);

	/** The path with skill names, its next step and its summary. */
	function withProgress(path: SavedPath) {
		const named = withNames(path, graph);
		return { ...named, next: nextStep(named) ?? null, summary: summary(path) };
	}

	for (const [action, mark] of Object.entries(markers)) {
		app.post(
			`/paths/:id/steps/:stepId/${action}`,
			{
				schema: {
					params: stepParams,
					response: { 200: markedPathSchema, 404: notFoundSchema },
				},
			},
			async (request, reply) => {
				const { id, stepId } = request.params;
				const path = getPath(db, id);
				if (path === undefined) return reply.code(404).send(pathNotFound(id));
				const marked = mark(path, stepId);
				if (marked === undefined) {
					return reply
						.code(404)
						.send(notFoundWith(`path ${id} has no step ${stepId}`));
				}
				const saved = saveStepStatuses(db, marked);
				if (saved === undefined) return reply.code(404).send(pathNotFound(id));
				return withProgress(saved);
			},
		);
	}

	app.get(
		"/paths/:id/next",
		{
			schema: {
				params: pathParams,
				response: { 200: progressSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const path = getPath(db, id);
			if (path === undefined) return reply.code(404).send(pathNotFound(id));
			const { next, summary } = withProgress(path);
			return { next, summary };
		},
	);
};
