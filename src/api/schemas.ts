import { z } from "zod";
import { aiMetaSchema, maxAiCalls } from "../domain/ai-meta.js";
import * as field from "../domain/fields.js";
import { gapItemSchema } from "../domain/gap.js";
import { goalSkillSuggestionSchema } from "../domain/goal-skills.js";
import { savedPathSchema, stepStatusSchema } from "../domain/path.js";
import { taskStatuses } from "../domain/tasks.js";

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

/** A profile's gap: the skills to learn, with current and target levels (D7). */
export const gapSchema = z.strictObject({ items: z.array(gapItemSchema) });

export type GapItem = Gap["items"][number];
export type Gap = z.infer<typeof gapSchema>;

/** A saved path as the API sends it: each step also has the skill's name. */
/** How many of a step's tasks are done (D37). percent is null for a step with no tasks. */
export const taskSummarySchema = z.strictObject({
	done: z.number().int().min(0),
	total: z.number().int().min(0),
	percent: z.number().int().min(0).max(100).nullable(),
	currentLevel: field.currentLevel,
});

export type TaskSummary = z.infer<typeof taskSummarySchema>;

export const pathResponseSchema = savedPathSchema.extend({
	steps: z.array(
		savedPathSchema.shape.steps.element.extend({
			skillName: z.string(),
			tasks: taskSummarySchema,
		}),
	),
});

export type NamedPath = z.infer<typeof pathResponseSchema>;
export type NamedStep = NamedPath["steps"][number];

const diffItem = z.strictObject({
	skillId: field.skillId,
	skillName: z.string(),
});

/** A replanned path also says what changed (D26). */
export const replannedPathSchema = pathResponseSchema.extend({
	diff: z.strictObject({
		added: z.array(diffItem),
		removed: z.array(diffItem.extend({ status: stepStatusSchema })),
		kept: z.array(diffItem),
		keptDone: z.array(diffItem),
	}),
});

export type ReplannedPath = z.infer<typeof replannedPathSchema>;
export type ReplanDiff = ReplannedPath["diff"];

/** The step to work on and how far along the path is (D25). */
export const progressSchema = z.strictObject({
	/** The step to work on; null when the path is finished. */
	next: pathResponseSchema.shape.steps.element.nullable(),
	summary: z.strictObject({
		percentDone: z.number().int().min(0).max(100),
		hoursLeft: z.number().int().min(0),
		weeksLeft: z.number().int().min(0),
		hoursSkipped: z.number().int().min(0),
		percentSkipped: z.number().int().min(0).max(100),
	}),
});

/** After a step changes: the path as stored, with its next step and summary. */
export const markedPathSchema = pathResponseSchema.extend(progressSchema.shape);

export type MarkedPath = z.infer<typeof markedPathSchema>;

/**
 * A change to a path that its rules refuse (D28). `kind` tells the screen
 * whether a confirm button can make it go through, or whether the path is
 * not the newest, so the screen loads the newest one (D43).
 */
export const conflictSchema = z.strictObject({
	statusCode: z.literal(409),
	error: z.literal("Conflict"),
	message: z.string(),
	kind: z.enum(["breaks-order", "needs-confirmation", "stale-path"]),
});

/**
 * A step's tasks, for the task popup (D37), with the step's status and
 * summary, which checking a task can change.
 */
export const stepTasksSchema = z.strictObject({
	position: z.number().int().min(1),
	status: stepStatusSchema,
	summary: taskSummarySchema,
	tasks: z.array(
		z.strictObject({
			id: z.string(),
			description: z.string(),
			requiredLevel: field.level,
			unlocksLevel: field.level,
			status: z.enum(taskStatuses),
		}),
	),
});

export type StepTasks = z.infer<typeof stepTasksSchema>;
export type StepTaskItem = StepTasks["tasks"][number];

/**
 * Today's task in standup mode (D38): a 20-minute piece of the next step's
 * current task, or that task itself when the AI could not be used.
 */
export const standupSchema = z.strictObject({
	/** The step it comes from: the next step to do. */
	position: z.number().int().min(1),
	skillName: z.string(),
	minutes: z.number().int().positive(),
	task: z.string().min(1),
	/** The step's task today's task is part of; null when the step has none to do. */
	partOf: z
		.strictObject({ id: z.string(), description: z.string() })
		.nullable(),
	meta: aiMetaSchema,
});

export type Standup = z.infer<typeof standupSchema>;

/**
 * The AI call log (D39): the last calls, newest first. "ok" means the AI's
 * answer passed the schema; a fallback gives the error's kind.
 */
export const aiCallsSchema = z.strictObject({
	calls: z
		.array(
			z.strictObject({
				feature: z.string(),
				at: z.iso.datetime(),
				ms: z.number().int().min(0),
				outcome: z.enum(["ok", "fallback"]),
				reason: z.string().nullable(),
			}),
		)
		.max(maxAiCalls),
});

export type AiCalls = z.infer<typeof aiCallsSchema>;
export type AiCallItem = AiCalls["calls"][number];

/** A task that needs a level the user has not reached yet (D37). */
export const lockedTaskSchema = z.strictObject({
	statusCode: z.literal(409),
	error: z.literal("Conflict"),
	message: z.string(),
	kind: z.literal("locked"),
});

/** A message sent while the coach still answers the profile's last one (D43). */
export const coachBusySchema = z.strictObject({
	statusCode: z.literal(409),
	error: z.literal("Conflict"),
	message: z.string(),
	kind: z.literal("busy"),
});

/** Earlier turns of the saved chat the model sees with a new message (D30, D36). */
export const maxChatHistory = 6;
/** The longest chat message or reply, in characters; a project goal's limit too. */
export const maxChatText = 2000;
/** The newest turns of the saved chat the page gets (D36). */
export const maxShownTurns = 50;

/**
 * A message to the coach (D30). The server keeps the chat and reads the
 * earlier turns itself (D36), so the page sends no history.
 */
export const agentMessageSchema = z.strictObject({
	message: z.string().trim().min(1).max(maxChatText),
	/** Goal skills, by id, the user confirmed skipping with the screen's button (D28). */
	confirmedSkips: z.array(field.skillId).max(20).default([]),
});

export type AgentMessage = z.input<typeof agentMessageSchema>;

/** The coach's answer (D30). */
export const agentAnswerSchema = z.strictObject({
	reply: z.string().min(1),
	/** What the agent changed: only tools that returned ok: true. */
	changes: z.array(
		z.strictObject({
			tool: z.enum([
				"moveStep",
				"skipStep",
				"setTaskDone",
				"addSkillToGoal",
				"removeSkillFromGoal",
			]),
			skillId: field.skillId,
			skillName: z.string(),
			summary: z.string(),
		}),
	),
	/**
	 * Goal skills the agent tried to skip and the rules refused until the
	 * user confirms (D28): the page offers a "Yes, skip" button for each.
	 */
	confirmSkips: z.array(diffItem),
	meta: aiMetaSchema,
});

export type AgentAnswer = z.infer<typeof agentAnswerSchema>;
export type AgentChange = AgentAnswer["changes"][number];

/** A turn of the saved chat (D36): the user's words, or the coach's whole answer. */
export const coachTurnSchema = z.discriminatedUnion("role", [
	z.strictObject({ role: z.literal("user"), text: z.string().min(1) }),
	z.strictObject({ role: z.literal("assistant"), answer: agentAnswerSchema }),
]);

export type CoachTurn = z.infer<typeof coachTurnSchema>;

/** The saved chat for the page: the newest turns, oldest first, and whether older ones exist. */
export const coachChatSchema = z.strictObject({
	turns: z.array(coachTurnSchema).max(maxShownTurns),
	more: z.boolean(),
});

export type CoachChat = z.infer<typeof coachChatSchema>;
