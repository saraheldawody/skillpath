import { z } from "zod";
import * as field from "./fields.js";
import { defaultTargetLevel } from "./gap.js";
import type { SkillGraph } from "./graph.js";

// Turning a free-text goal into skills: the answer asked of the AI, the
// checks that answer must pass, and the text search used when there is no AI.

/** At most this many skills are suggested for a goal. */
export const maxGoalSkills = 8;
/** Longer reasons are cut, so one answer cannot fill the screen. */
export const maxWhyLength = 200;
/** Same limit as a profile's custom skill name. */
export const maxCustomNameLength = 100;
/** Shown with a suggested skill that skills.json does not have. */
export const notInGraphLabel = "not in skill graph";

/**
 * The answer the AI is asked for. It is loose on purpose: an unknown id or
 * a ninth skill is removed by checkGoalSkills instead of failing the answer.
 */
export const goalSkillsAnswerSchema = z.object({
	skills: z.array(
		z.object({
			// No .int(): it would add JSON Schema bounds the model reads. A
			// non-integer id is not in the graph, so the checks remove it.
			skillId: z
				.number()
				.nullable()
				.describe(
					"The id from the skill list, or null if no listed skill fits",
				),
			customName: z
				.string()
				.optional()
				.describe("The skill's name, only when skillId is null"),
			level: field.level.describe(
				"The level this goal needs: 1 basics, 3 works independently, 5 expert",
			),
			why: z
				.string()
				.describe("One short sentence on why the goal needs this skill"),
		}),
	),
});

export type GoalSkillsAnswer = z.infer<typeof goalSkillsAnswerSchema>;

/** A suggested skill: one from the graph, or a named skill the graph does not have. */
export const goalSkillSuggestionSchema = z.union([
	z.strictObject({
		skillId: field.skillId,
		skillName: z.string(),
		level: field.level,
		why: z.string(),
	}),
	z.strictObject({
		customName: z.string().min(1),
		level: field.level,
		why: z.string(),
		label: z.literal(notInGraphLabel),
	}),
]);

export type GoalSkillSuggestion = z.infer<typeof goalSkillSuggestionSchema>;

/** Collects suggestions, skipping a skill already suggested, up to maxGoalSkills. */
function suggestionList() {
	const list: GoalSkillSuggestion[] = [];
	const seen = new Set<string>();
	return {
		list,
		add(key: string, suggestion: GoalSkillSuggestion) {
			if (seen.has(key) || list.length >= maxGoalSkills) return;
			seen.add(key);
			list.push(suggestion);
		},
	};
}

const tidy = (text: string, max: number) =>
	text.trim().replace(/\s+/g, " ").slice(0, max).trim();

/**
 * The AI's answer, checked against the graph. An id the graph does not have
 * is removed; the skill stays only if it has a name. A name the graph knows
 * becomes that graph skill; other names are labelled "not in skill graph".
 * Repeats are dropped and at most 8 skills are kept, in the AI's order.
 */
export function checkGoalSkills(
	answer: GoalSkillsAnswer,
	graph: SkillGraph,
): GoalSkillSuggestion[] {
	const suggestions = suggestionList();
	for (const item of answer.skills) {
		const why = tidy(item.why, maxWhyLength);
		const customName = tidy(item.customName ?? "", maxCustomNameLength);
		const skill =
			(item.skillId === null ? undefined : graph.getSkill(item.skillId)) ??
			(customName === "" ? undefined : graph.findSkillByName(customName));
		if (skill !== undefined) {
			suggestions.add(`id:${skill.id}`, {
				skillId: skill.id,
				skillName: skill.name,
				level: item.level,
				why,
			});
		} else if (customName !== "") {
			suggestions.add(`name:${customName.toLowerCase()}`, {
				customName,
				level: item.level,
				why,
				label: notInGraphLabel,
			});
		}
	}
	return suggestions.list;
}

/** The longest skill name, "Microsoft Power Platform", has 3 words. */
const maxPhraseWords = 3;

/**
 * Skill names and short names that are also everyday words. In free text
 * they count only when written with a capital letter: "Go", not "go" (D20).
 */
export const everydayWords: ReadonlySet<string> = new Set([
	"go",
	"next",
	"express",
	"react",
	"spring",
	"node",
	"nest",
	"design",
	"mobile",
	"agile",
	"rag",
	"bash",
]);

/** Words of the text, without the punctuation around them. ".NET", "C#" and "Node.js" stay whole. */
function words(text: string): string[] {
	return text
		.split(/[\s,;/]+/)
		.map((word) => word.replace(/^[("'[]+/, "").replace(/[.:!?)"'\]]+$/, ""))
		.filter((word) => word !== "");
}

/**
 * The fallback when the AI is not available (D20): skill names written in
 * the goal, found with findSkillByName on every phrase of 1 to 3 words,
 * longest first, so "REST API" wins over "API". Each is suggested at the
 * default level, in the order it appears, at most 8.
 */
export function findSkillsInText(
	text: string,
	graph: SkillGraph,
): GoalSkillSuggestion[] {
	const suggestions = suggestionList();
	const all = words(text);
	let i = 0;
	while (i < all.length) {
		let length = Math.min(maxPhraseWords, all.length - i);
		for (; length > 0; length--) {
			const phrase = all.slice(i, i + length).join(" ");
			const skill = graph.findSkillByName(phrase);
			if (skill === undefined) continue;
			if (length === 1 && isLowerCaseEverydayWord(phrase)) continue;
			suggestions.add(`id:${skill.id}`, {
				skillId: skill.id,
				skillName: skill.name,
				level: defaultTargetLevel,
				why: `"${phrase}" is in your goal`,
			});
			break;
		}
		i += Math.max(length, 1);
	}
	return suggestions.list;
}

const isLowerCaseEverydayWord = (word: string) =>
	everydayWords.has(word.toLowerCase()) && !/^\p{Lu}/u.test(word);
