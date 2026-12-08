import { z } from "zod";
import type { Dataset } from "./data.js";
import * as field from "./fields.js";

/** A skill the person has: a graph skill by id, or a custom name for skills not in the graph. */
export const profileSkillSchema = z.union([
	z.strictObject({ skillId: field.skillId, level: field.level }),
	z.strictObject({
		customName: z.string().trim().min(1).max(100),
		level: field.level,
	}),
]);

/** A person's skill list. A skill may appear once: graph skills by id, custom names ignoring case. */
export const profileSkillsSchema = z
	.array(profileSkillSchema)
	.superRefine((skills, ctx) => {
		const seen = new Set<string>();
		for (const [i, skill] of skills.entries()) {
			const key =
				"skillId" in skill
					? `id:${skill.skillId}`
					: `name:${skill.customName.toLowerCase()}`;
			if (seen.has(key)) {
				ctx.addIssue({
					code: "custom",
					path: [i],
					message: "this skill is listed more than once",
				});
			}
			seen.add(key);
		}
	});

export const goalSchema = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("role"), roleId: z.string().min(1) }),
	z.strictObject({
		kind: z.literal("stack"),
		skillIds: z.array(field.skillId).min(1),
	}),
	z.strictObject({
		kind: z.literal("project"),
		description: z.string().trim().min(1).max(2000),
		// The skills the description needs, each with its target level (D18).
		// Empty until the user confirms them.
		skills: z.array(
			z.strictObject({ skillId: field.skillId, level: field.level }),
		),
	}),
]);

/** A profile before it is stored: everything except the id. */
export const newProfileSchema = z.strictObject({
	name: z.string().trim().min(1).max(100),
	yearsOfExperience: z.number().int().min(0).max(60),
	weeklyHours: field.weeklyHours,
	skills: profileSkillsSchema,
	goal: goalSchema,
});

/** Name, years and hours: what the profile says about the person, changed together (D35). */
export const aboutSchema = newProfileSchema.pick({
	name: true,
	yearsOfExperience: true,
	weeklyHours: true,
});

/** A skill the user added to their gap, or removed from it. */
export const gapChoiceSchema = z.discriminatedUnion("choice", [
	z.strictObject({
		choice: z.literal("add"),
		skillId: field.skillId,
		targetLevel: field.level,
	}),
	z.strictObject({ choice: z.literal("remove"), skillId: field.skillId }),
]);

/** A stored profile. Gap choices start empty and change through the gap routes. */
export const profileSchema = z.strictObject({
	id: z.uuid(),
	...newProfileSchema.shape,
	gapChoices: z.array(gapChoiceSchema),
});

export type ProfileSkill = z.infer<typeof profileSkillSchema>;
export type Goal = z.infer<typeof goalSchema>;
export type NewProfile = z.infer<typeof newProfileSchema>;
export type About = z.infer<typeof aboutSchema>;
export type GapChoice = z.infer<typeof gapChoiceSchema>;
export type Profile = z.infer<typeof profileSchema>;

/** A reference to a skill or role that the data files do not have. */
export type RefIssue = { path: (string | number)[]; message: string };

/** Ids that are not positive integers are left to the schema, so each problem is reported once. */
const isSkillId = (id: number): boolean => field.skillId.safeParse(id).success;

/** Graph skills in the list that are not in skills.json. Custom names are not checked. */
export function unknownSkillRefs(
	skills: readonly ProfileSkill[],
	dataset: Pick<Dataset, "skillsById">,
): RefIssue[] {
	const issues: RefIssue[] = [];
	for (const [i, skill] of skills.entries()) {
		if (
			"skillId" in skill &&
			isSkillId(skill.skillId) &&
			!dataset.skillsById.has(skill.skillId)
		) {
			issues.push({
				path: [i, "skillId"],
				message: `skill ${skill.skillId} does not exist`,
			});
		}
	}
	return issues;
}

/** The goal's role or skills, if roles.json or skills.json does not have them. */
export function unknownGoalRefs(
	goal: Goal,
	dataset: Pick<Dataset, "skillsById" | "roles">,
): RefIssue[] {
	if (goal.kind === "role") {
		if (dataset.roles.some((role) => role.id === goal.roleId)) return [];
		const known = dataset.roles.map((role) => role.id).join(", ");
		return [
			{
				path: ["roleId"],
				message: `role "${goal.roleId}" does not exist (known roles: ${known})`,
			},
		];
	}
	const ids =
		goal.kind === "stack"
			? goal.skillIds.map((id, i) => ({ id, path: ["skillIds", i] }))
			: goal.skills.map((s, i) => ({
					id: s.skillId,
					path: ["skills", i, "skillId"],
				}));
	return ids.flatMap(({ id, path }) =>
		!isSkillId(id) || dataset.skillsById.has(id)
			? []
			: [{ path, message: `skill ${id} does not exist` }],
	);
}
