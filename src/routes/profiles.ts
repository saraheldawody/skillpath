import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import {
	createProfile,
	getProfile,
	replaceSkills,
	setAbout,
	setGoal,
} from "../db/profiles.js";
import type { Dataset } from "../domain/data.js";
import {
	aboutSchema,
	goalSchema,
	newProfileSchema,
	profileSchema,
	profileSkillsSchema,
	type RefIssue,
	unknownGoalRefs,
	unknownSkillRefs,
} from "../domain/profile.js";
import { notFound, notFoundSchema, profileParams } from "./shared.js";

export type ProfileRoutesOptions = { db: Db; dataset: Dataset };

/** Turns unknown skill and role ids into Zod issues, so they become 400s like any other bad body. */
function addIssues(
	ctx: z.RefinementCtx,
	issues: RefIssue[],
	prefix: (string | number)[] = [],
): void {
	for (const issue of issues) {
		ctx.addIssue({
			code: "custom",
			path: [...prefix, ...issue.path],
			message: issue.message,
		});
	}
}

export const profileRoutes: FastifyPluginAsyncZod<
	ProfileRoutesOptions
> = async (app, { db, dataset }) => {
	const newProfileBody = newProfileSchema.superRefine((profile, ctx) => {
		addIssues(ctx, unknownSkillRefs(profile.skills, dataset), ["skills"]);
		addIssues(ctx, unknownGoalRefs(profile.goal, dataset), ["goal"]);
	});
	const skillsBody = profileSkillsSchema.superRefine((skills, ctx) => {
		addIssues(ctx, unknownSkillRefs(skills, dataset));
	});
	const goalBody = goalSchema.superRefine((goal, ctx) => {
		addIssues(ctx, unknownGoalRefs(goal, dataset));
	});

	app.post(
		"/profiles",
		{
			schema: {
				body: newProfileBody,
				response: { 201: profileSchema },
			},
		},
		async (request, reply) => {
			const profile = createProfile(db, request.body);
			return reply
				.code(201)
				.header("location", `/profiles/${profile.id}`)
				.send(profile);
		},
	);

	app.get(
		"/profiles/:id",
		{
			schema: {
				params: profileParams,
				response: { 200: profileSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = getProfile(db, id);
			return profile ?? reply.code(404).send(notFound(id));
		},
	);

	app.put(
		"/profiles/:id/skills",
		{
			schema: {
				params: profileParams,
				body: skillsBody,
				response: { 200: profileSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = replaceSkills(db, id, request.body);
			return profile ?? reply.code(404).send(notFound(id));
		},
	);

	/** Name, years and hours, which the page can change since D35. */
	app.put(
		"/profiles/:id/about",
		{
			schema: {
				params: profileParams,
				body: aboutSchema,
				response: { 200: profileSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = setAbout(db, id, request.body);
			return profile ?? reply.code(404).send(notFound(id));
		},
	);

	app.put(
		"/profiles/:id/goal",
		{
			schema: {
				params: profileParams,
				body: goalBody,
				response: { 200: profileSchema, 404: notFoundSchema },
			},
		},
		async (request, reply) => {
			const { id } = request.params;
			const profile = setGoal(db, id, request.body);
			return profile ?? reply.code(404).send(notFound(id));
		},
	);
};
