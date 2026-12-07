import { z } from "zod";
import { aiMetaSchema } from "../domain/ai-meta.js";
import * as field from "../domain/fields.js";
import { goalSkillSuggestionSchema } from "../domain/goal-skills.js";

// Answers of the API that the page reads (D32). The routes answer with these
// schemas and the page parses with them, so both sides agree. Pure Zod: the
// page's bundle can import this file.

/** Whether the server has AI on, for the page's badge. */
export const aiStatusSchema = z.strictObject({ ai: z.enum(["on", "off"]) });

export type AiStatus = z.infer<typeof aiStatusSchema>["ai"];

/** The skill and role names the page's pickers offer. */
export const catalogSchema = z.strictObject({
	skills: z.array(z.strictObject({ id: field.skillId, name: z.string() })),
	roles: z.array(z.strictObject({ id: z.string(), name: z.string() })),
});

export type Catalog = z.infer<typeof catalogSchema>;

/** Skills suggested for a free-text goal, with meta (D23); a fallback also offers the roles. */
export const goalUnderstandingSchema = z.union([
	z.strictObject({
		skills: z.array(goalSkillSuggestionSchema),
		meta: aiMetaSchema.options[0],
	}),
	z.strictObject({
		skills: z.array(goalSkillSuggestionSchema),
		roles: z.array(z.strictObject({ id: z.string(), name: z.string() })),
		meta: aiMetaSchema.options[1],
	}),
]);

export type GoalUnderstanding = z.infer<typeof goalUnderstandingSchema>;
