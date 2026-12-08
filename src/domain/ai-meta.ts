import { z } from "zod";

/** How many calls the AI call log keeps, newest first (D39). */
export const maxAiCalls = 50;

/** Where an answer that used AI came from. The database checks saved paths against the same list. */
export const aiSources = ["ai", "fallback"] as const;

/**
 * How an answer that used AI was made, for the screen's badge (D23). A
 * fallback always has a note: why the AI was not used, and what to do. An
 * answer made without asking the AI has no meta at all.
 */
export const aiMetaSchema = z.discriminatedUnion("source", [
	z.strictObject({ source: z.literal("ai") }),
	z.strictObject({ source: z.literal("fallback"), note: z.string().min(1) }),
]);

export type AiMeta = z.infer<typeof aiMetaSchema>;
export type AiAnswerMeta = Extract<AiMeta, { source: "ai" }>;
export type FallbackMeta = Extract<AiMeta, { source: "fallback" }>;
