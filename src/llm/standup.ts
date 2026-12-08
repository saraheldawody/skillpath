import type { AiMeta } from "../domain/ai-meta.js";
import type { Task } from "../domain/data.js";
import {
	checkStandupAnswer,
	fallbackTask,
	standupAnswerSchema,
	standupMinutes,
} from "../domain/standup.js";
import type { LlmClient } from "./client.js";

// AI job: standup mode (D38). The AI splits the step's current task, or the
// step itself when it has no tasks, into 20-minute pieces, and the first one
// is today's task. Only the app's own data is sent: the skill, its levels and
// the task's words, never anything the user typed.

/** What standup needs to know about the step. */
export type StandupStep = Readonly<{
	skillName: string;
	fromLevel: number;
	toLevel: number;
	/** The level the user has reached in the step through its tasks (D37). */
	currentLevel: number;
}>;

export type StandupTask = Readonly<{
	task: string;
	/** The tasks.json task today's task is part of; null for a step without one. */
	partOf: Readonly<{ id: string; description: string }> | null;
	meta: AiMeta;
}>;

export const standupSystem = `You plan short study sessions for a developer who has ${standupMinutes} minutes today. You get a skill, the levels the learner is working between, and the task they are on. Split that task into pieces of about ${standupMinutes} minutes each, in the order to do them.
- Each piece is one concrete action, written as an instruction, that can be finished in ${standupMinutes} minutes.
- The first piece must make sense on its own, as the only thing done today.
- Do not include links, web addresses, website names or course names.`;

/** The skill, its levels and the task to split. */
export function standupPrompt(
	step: StandupStep,
	current: Task | undefined,
): string {
	const levels = `Levels: from ${step.fromLevel} to ${step.toLevel} (1 basics, 5 expert); the learner is at level ${step.currentLevel} now.`;
	const task =
		current === undefined
			? `Task: there is no listed task to do for this skill, so split the work left to reach level ${step.toLevel}.`
			: `Task: ${current.description}`;
	return `Skill: ${step.skillName}\n${levels}\n${task}`;
}

/** Why the AI's piece was not used, then what was used instead. */
export function standupNote(aiAnswered: boolean, hasTask: boolean): string {
	const why = aiAnswered
		? "The AI's answer could not be used"
		: "AI is not available right now";
	const instead = hasTask
		? "today's task is your step's next task as it is"
		: "today's task is a general one for this skill";
	return `${why}, so ${instead}.`;
}

/** Today's 20-minute task from the step's current task, with the AI or without it. */
export async function standupTask(
	step: StandupStep,
	current: Task | undefined,
	llm: LlmClient,
): Promise<StandupTask> {
	const partOf =
		current === undefined
			? null
			: { id: current.id, description: current.description };
	const result = await llm.generate({
		feature: "standup",
		schema: standupAnswerSchema,
		system: standupSystem,
		prompt: standupPrompt(step, current),
	});
	const piece = result.ok ? checkStandupAnswer(result.value) : undefined;
	if (piece !== undefined) {
		return { task: piece, partOf, meta: { source: "ai" } };
	}
	return {
		task: fallbackTask(step.skillName, current),
		partOf,
		meta: {
			source: "fallback",
			note: standupNote(result.ok, current !== undefined),
		},
	};
}
