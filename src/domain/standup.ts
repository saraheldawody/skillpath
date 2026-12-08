import { z } from "zod";
import type { Task } from "./data.js";
import { stepTasks } from "./tasks.js";

// Standup mode (D38): "I have 20 minutes" gives one small task for today
// from the next step. The AI breaks the step's current task into 20-minute
// pieces; code checks its answer; without a usable one, the task itself is
// today's task. Pure: no db, no llm.

/** How long a standup task takes. */
export const standupMinutes = 20;

/** The longest piece the page shows; a longer answer is not a 20-minute task. */
export const maxPieceLength = 240;

/**
 * What the AI answers: the pieces in the order to do them. Plain strings,
 * with no length limits in the schema: Claude's structured outputs refuse
 * them, so checkStandupAnswer checks the pieces instead.
 */
export const standupAnswerSchema = z.object({
	pieces: z
		.array(
			z
				.string()
				.describe(
					"One concrete action that takes about 20 minutes, written as an instruction, with no links",
				),
		)
		.describe("The task split into 20-minute pieces, in the order to do them"),
});

export type StandupAnswer = z.infer<typeof standupAnswerSchema>;

/**
 * True when the text has a link or a web address. The AI often makes up
 * links, so a piece with one is not used (D38).
 */
export function hasLink(text: string): boolean {
	return /https?:|www\.|\b[\w-]+\.(com|org|net|io|dev|edu|ai|co)\b/i.test(text);
}

/** The AI's first piece, trimmed, if it is short and has no link; otherwise undefined. */
export function checkStandupAnswer(answer: StandupAnswer): string | undefined {
	const first = answer.pieces[0]?.trim() ?? "";
	if (first === "" || first.length > maxPieceLength || hasLink(first)) {
		return undefined;
	}
	return first;
}

/** The part of a step standup reads. */
type StepRange = Readonly<{
	skillId: number;
	fromLevel: number;
	toLevel: number;
}>;

/** The step's first task the user can do now: not done and not locked. */
export function currentTask(
	step: StepRange,
	tasks: readonly Task[],
	doneIds: ReadonlySet<string>,
): Task | undefined {
	return stepTasks(step, tasks, doneIds).find(
		(task) => task.status === "available",
	);
}

/**
 * Today's task without AI: the step's current task, or, for a step with
 * none, the challenge's own fallback. Neither has a link.
 */
export function fallbackTask(
	skillName: string,
	current: Task | undefined,
): string {
	return (
		current?.description ??
		`Read the official intro to ${skillName} for ${standupMinutes} minutes.`
	);
}
