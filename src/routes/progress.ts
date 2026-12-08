import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import {
	conflictSchema,
	markedPathSchema,
	progressSchema,
} from "../api/schemas.js";
import type { Db } from "../db/client.js";
import {
	getPath,
	isNewestPath,
	saveStepOrder,
	saveStepStatuses,
} from "../db/paths.js";
import { getDoneTaskIdsForPath } from "../db/tasks.js";
import type { Dataset } from "../domain/data.js";
import { buildGraph } from "../domain/graph.js";
import { type SavedPath, settableStatuses } from "../domain/path.js";
import {
	completeStep,
	type EditResult,
	moveStep,
	type Refusal,
	setStepStatus,
	skipStep,
} from "../domain/path-edits.js";
import { nextStep, summary } from "../domain/progress.js";
import { pathForPage } from "./path.js";
import { badRequest, notFoundSchema, notFoundWith, pathId } from "./shared.js";

export type ProgressRoutesOptions = { db: Db; dataset: Dataset };

const pathParams = z.strictObject({ id: pathId });
/** A step is named by its position in the path, from 1 (D25). */
const stepParams = z.strictObject({
	id: pathId,
	stepId: z.coerce.number().int().positive(),
});

/**
 * The user confirms skipping a goal step with `{ "confirm": true }` (D28).
 * Without a body, which Fastify gives as null, it is not confirmed.
 */
const skipBody = z
	.strictObject({ confirm: z.boolean() })
	.nullish()
	.transform((body) => ({ confirm: body?.confirm ?? false }));

/** The status picked in the dropdown (D40); a skip has its own route (D28). */
const statusBody = z.strictObject({ status: z.enum(settableStatuses) });

/** The position to move the step to, from 1. */
const moveBody = z.strictObject({ to: z.number().int().positive() });

const changeResponses = {
	200: markedPathSchema,
	404: notFoundSchema,
	409: conflictSchema,
};

export const progressRoutes: FastifyPluginAsyncZod<
	ProgressRoutesOptions
> = async (app, { db, dataset }) => {
	const graph = buildGraph(dataset.skills);
	const orderData = { graph, prereqs: dataset.prereqs };

	const pathNotFound = (id: string) =>
		notFoundWith(`path ${id} does not exist`);

	/** The path for the page, with its next step and its summary. */
	function withProgress(path: SavedPath) {
		const named = pathForPage(path, {
			graph,
			tasks: dataset.tasks,
			doneIds: getDoneTaskIdsForPath(db, path.id),
		});
		return { ...named, next: nextStep(named) ?? null, summary: summary(path) };
	}

	/**
	 * A refusal as an HTTP answer: 404 for a step that does not exist, 400 for
	 * a place outside the path, 409 for a rule (D28).
	 */
	function refused(refusal: Refusal) {
		if (refusal.kind === "bad-position") throw badRequest(refusal.reason);
		if (refusal.kind === "no-step") {
			return { status: 404, body: notFoundWith(refusal.reason) } as const;
		}
		const body = {
			statusCode: 409,
			error: "Conflict",
			message: refusal.reason,
			kind: refusal.kind,
		} as const;
		return { status: 409, body } as const;
	}

	/** A change to a path that is not the profile's newest version (D43). */
	const stale = (id: string) =>
		({
			status: 409,
			body: {
				statusCode: 409,
				error: "Conflict",
				message: `path ${id} is not the newest version: the path changed since it was read`,
				kind: "stale-path",
			},
		}) as const;

	/**
	 * Applies a change to the stored path and saves it: the shared steps of
	 * the done, status, skip and move routes. Only the profile's newest path
	 * can change, so an old page cannot change an old version (D43).
	 */
	function change(
		id: string,
		edit: (path: SavedPath) => EditResult<SavedPath>,
		save: (db: Db, path: SavedPath) => SavedPath | undefined,
	) {
		const path = getPath(db, id);
		if (path === undefined) {
			return { status: 404, body: pathNotFound(id) } as const;
		}
		if (!isNewestPath(db, id)) return stale(id);
		const edited = edit(path);
		if (!edited.ok) return refused(edited);
		const saved = save(db, edited.path);
		if (saved === undefined) {
			return { status: 404, body: pathNotFound(id) } as const;
		}
		return { status: 200, body: withProgress(saved) } as const;
	}

	app.post(
		"/paths/:id/steps/:stepId/done",
		{ schema: { params: stepParams, response: changeResponses } },
		async (request, reply) => {
			const { id, stepId } = request.params;
			const answer = change(
				id,
				(path) => completeStep(path, stepId),
				saveStepStatuses,
			);
			return reply.code(answer.status).send(answer.body);
		},
	);

	/** Sets a step to todo, in progress or done, from the status dropdown (D40). */
	app.put(
		"/paths/:id/steps/:stepId/status",
		{
			schema: {
				params: stepParams,
				body: statusBody,
				response: changeResponses,
			},
		},
		async (request, reply) => {
			const { id, stepId } = request.params;
			const answer = change(
				id,
				(path) => setStepStatus(path, stepId, request.body.status),
				saveStepStatuses,
			);
			return reply.code(answer.status).send(answer.body);
		},
	);

	/** Skips a step; a goal step only with `{ "confirm": true }` (D28). */
	app.post(
		"/paths/:id/steps/:stepId/skip",
		{
			schema: { params: stepParams, body: skipBody, response: changeResponses },
		},
		async (request, reply) => {
			const { id, stepId } = request.params;
			const { confirm } = request.body;
			const answer = change(
				id,
				(path) => skipStep(path, stepId, { confirmed: confirm, graph }),
				saveStepStatuses,
			);
			return reply.code(answer.status).send(answer.body);
		},
	);

	/** Moves a step to another position, unless a step would come before one it needs (D28). */
	app.post(
		"/paths/:id/steps/:stepId/move",
		{
			schema: { params: stepParams, body: moveBody, response: changeResponses },
		},
		async (request, reply) => {
			const { id, stepId } = request.params;
			const answer = change(
				id,
				(path) => moveStep(path, stepId, request.body.to, orderData),
				saveStepOrder,
			);
			return reply.code(answer.status).send(answer.body);
		},
	);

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
