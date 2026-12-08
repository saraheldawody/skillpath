import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { pathResponseSchema, replannedPathSchema } from "../api/schemas.js";
import type { Db } from "../db/client.js";
import { getLatestPath } from "../db/paths.js";
import { getProfile } from "../db/profiles.js";
import { getDoneTaskIds } from "../db/tasks.js";
import type { Dataset, Task } from "../domain/data.js";
import { buildGraph, type SkillGraph } from "../domain/graph.js";
import type { SavedPath } from "../domain/path.js";
import type { Profile } from "../domain/profile.js";
import { taskSummary } from "../domain/tasks.js";
import type { LlmClient } from "../llm/client.js";
import { createPlanner } from "../planner.js";
import {
	noPathYet,
	notFound,
	notFoundSchema,
	profileParams,
	serverError,
} from "./shared.js";

export type PathRoutesOptions = { db: Db; dataset: Dataset; llm: LlmClient };

/** What a path needs to be shown: the skill names, and the tasks and which are done (D37). */
export type PageInfo = Readonly<{
	graph: SkillGraph;
	tasks: readonly Task[];
	doneIds: ReadonlySet<string>;
}>;

/** The path as the page gets it: each step with its skill's name and its task summary. */
export function pathForPage(path: SavedPath, info: PageInfo) {
	return {
		...path,
		steps: path.steps.map((step) => ({
			...step,
			skillName:
				info.graph.getSkill(step.skillId)?.name ?? `skill ${step.skillId}`,
			tasks: taskSummary(step, info.tasks, info.doneIds),
		})),
	};
}

export const pathRoutes: FastifyPluginAsyncZod<PathRoutesOptions> = async (
	app,
	{ db, dataset, llm },
) => {
	const graph = buildGraph(dataset.skills);
	const plan = createPlanner({ db, dataset, llm });
	const forPage = (path: SavedPath, profileId: string) =>
		pathForPage(path, {
			graph,
			tasks: dataset.tasks,
			doneIds: getDoneTaskIds(db, profileId),
		});

	/** Plans and saves the path (D26, D27): undefined if the profile is gone, a 500 for bad data files. */
	async function planAndSave(
		profile: Profile,
		previous: SavedPath | undefined,
	) {
		const planned = await plan(profile, previous);
		if (planned === undefined) return undefined;
		if (!planned.ok) throw serverError(planned.error);
		return { path: forPage(planned.path, profile.id), diff: planned.diff };
	}

	/** Builds the path from scratch: a new version, every step todo. */
	app.post(
		"/profiles/:id/path",
		{
			schema: {
				params: profileParams,
				response: { 201: pathResponseSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = getProfile(db, id);
			if (profile === undefined) return reply.code(404).send(notFound(id));

			const planned = await planAndSave(profile, undefined);
			if (planned === undefined) return reply.code(404).send(notFound(id));
			return reply
				.code(201)
				.header("location", `/profiles/${id}/path`)
				.send(planned.path);
		},
	);

	/**
	 * Builds the path again after the goal or skills change, keeping the work
	 * done on the newest path, and says what changed (D26). The old version
	 * is kept. Without a path yet, it builds version 1 with every step added.
	 */
	app.post(
		"/profiles/:id/path/replan",
		{
			schema: {
				params: profileParams,
				response: { 201: replannedPathSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = getProfile(db, id);
			if (profile === undefined) return reply.code(404).send(notFound(id));

			const planned = await planAndSave(profile, getLatestPath(db, id));
			if (planned === undefined) return reply.code(404).send(notFound(id));
			return reply
				.code(201)
				.header("location", `/profiles/${id}/path`)
				.send({ ...planned.path, diff: planned.diff });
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
			if (path === undefined) return reply.code(404).send(noPathYet(id));
			return forPage(path, id);
		},
	);
};
