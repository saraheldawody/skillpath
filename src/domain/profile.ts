import { z } from "zod";

const skillId = z.number().int().positive();
const level = z.number().int().min(1).max(5);

/** A skill the person has: a graph skill by id, or a custom name for skills not in the graph. */
export const profileSkillSchema = z.union([
	z.strictObject({ skillId, level }),
	z.strictObject({ customName: z.string().trim().min(1).max(100), level }),
]);

export const goalSchema = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("role"), roleId: z.string().min(1) }),
	z.strictObject({
		kind: z.literal("stack"),
		skillIds: z.array(skillId).min(1),
	}),
	z.strictObject({
		kind: z.literal("project"),
		description: z.string().trim().min(1).max(2000),
		// Empty for now; free-text goals get matched to skills on day 3.
		skillIds: z.array(skillId),
	}),
]);

export const profileSchema = z
	.strictObject({
		id: z.uuid(),
		name: z.string().trim().min(1).max(100),
		yearsOfExperience: z.number().int().min(0).max(60),
		weeklyHours: z.number().int().min(1).max(168),
		skills: z.array(profileSkillSchema),
		goal: goalSchema,
	})
	.superRefine((profile, ctx) => {
		const seen = new Set<string>();
		for (const [i, skill] of profile.skills.entries()) {
			const key =
				"skillId" in skill
					? `id:${skill.skillId}`
					: `name:${skill.customName.toLowerCase()}`;
			if (seen.has(key)) {
				ctx.addIssue({
					code: "custom",
					path: ["skills", i],
					message: "this skill is listed more than once",
				});
			}
			seen.add(key);
		}
	});

export type ProfileSkill = z.infer<typeof profileSkillSchema>;
export type Goal = z.infer<typeof goalSchema>;
export type Profile = z.infer<typeof profileSchema>;
