import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "../db/client.js";
import {
	createProfile,
	getProfile,
	replaceSkills,
	setGoal,
} from "../db/profiles.js";
import type { Dataset } from "../domain/data.js";
import {
	goalSchema,
	newProfileSchema,
	profileSchema,
	profileSkillsSchema,
	type RefIssue,
	unknownGoalRefs,
	unknownSkillRefs,
} from "../domain/profile.js";

export type ProfileRoutesOptions = { db: Db; dataset: Dataset };

// Stored ids are lower case; a UUID typed in upper case is the same id.
const params = z.strictObject({ id: z.uuid().toLowerCase() });

const notFoundSchema = z.strictObject({
	statusCode: z.literal(404),
	error: z.literal("Not Found"),
	message: z.string(),
});

function notFound(id: string) {
	return {
		statusCode: 404,
		error: "Not Found",
		message: `profile ${id} does not exist`,
	} as const;
}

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
				params,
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
				params,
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

	app.put(
		"/profiles/:id/goal",
		{
			schema: {
				params,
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
