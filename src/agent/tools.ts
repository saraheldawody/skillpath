import { z } from "zod";
import type { Db } from "../db/client.js";
import { getLatestPath, saveStepOrder, saveStepStatuses } from "../db/paths.js";
import { getProfile, saveGapChoice } from "../db/profiles.js";
import {
	getDoneTaskIds,
	getDoneTaskIdsForPath,
	saveTaskChange,
} from "../db/tasks.js";
import type { Dataset } from "../domain/data.js";
import { explainStep } from "../domain/explain-step.js";
import * as field from "../domain/fields.js";
import { checkGapChoice, defaultTargetLevel } from "../domain/gap.js";
import { buildGraph } from "../domain/graph.js";
import type { SavedPath } from "../domain/path.js";
import {
	type EditResult,
	moveStep,
	type Refusal,
	skillName,
	skipStep,
} from "../domain/path-edits.js";
import type { GapChoice, Goal, Profile } from "../domain/profile.js";
import { nextStep, summary } from "../domain/progress.js";
import { changeTask, stepTasks, taskSummary } from "../domain/tasks.js";
import type { LlmClient } from "../llm/client.js";
import { createPlannerWithoutAi } from "../planner.js";

// The path negotiator's tools (D29). Each one parses the model's input with
// Zod and calls the same domain functions as the screen's buttons (D28), so
// the agent can do nothing a button would refuse. The task tools (D42) use
// the rules of the task popup (D37, D40). A tool never waits: it does not
// call the AI, so a run that times out cannot stop one halfway (D43).

/**
 * What a tool gives back to the agent: its result, or why it refused. A
 * refusal by a path rule also has the rule's kind (D28), as the buttons' 409
 * does, so code can tell a skip that waits for the user's confirmation.
 */
export type ToolResult =
	| ({ readonly ok: true } & Readonly<Record<string, unknown>>)
	| {
			readonly ok: false;
			readonly reason: string;
			readonly kind?: Refusal["kind"];
	  };

/** Whom the tools act for. It comes from the request, never from the model (D29). */
export type AgentSession = {
	readonly profileId: string;
	/**
	 * Goal skills, by id, whose skip the user confirmed with the screen's
	 * button (D28). The model has no way to add to it.
	 */
	readonly confirmedSkips: ReadonlySet<number>;
};

export type AgentTool = {
	readonly name: string;
	/** For the model: what the tool does and when to use it. */
	readonly description: string;
	/** The input the model must give. */
	readonly input: z.ZodType;
	/**
	 * Parses the model's input, then runs the tool. Bad input is refused, not
	 * thrown. Synchronous, so a tool cannot wait halfway through (D43).
	 */
	readonly run: (input: unknown, session: AgentSession) => ToolResult;
};

export type AgentToolDeps = { db: Db; dataset: Dataset; llm: LlmClient };

/** A tool whose input is parsed with its schema before `run` sees it. */
function defineTool<S extends z.ZodType>(tool: {
	name: string;
	description: string;
	input: S;
	run: (input: z.infer<S>, session: AgentSession) => ToolResult;
}): AgentTool {
	return {
		name: tool.name,
		description: tool.description,
		input: tool.input,
		run(input, session) {
			const parsed = tool.input.safeParse(input);
			if (!parsed.success) {
				return {
					ok: false,
					reason: `bad input for ${tool.name}: ${z.prettifyError(parsed.error)}`,
				};
			}
			return tool.run(parsed.data, session);
		},
	};
}

/** A refused call, as a tool gives it back. */
type Refused = Extract<ToolResult, { ok: false }>;

const refuse = (reason: string): Refused => ({ ok: false, reason });

const noInput = z.strictObject({});
const stepInput = z.strictObject({
	skillId: field.skillId.describe("The step's skill id, from getPath"),
});
/** A task is named by its id, which does not change when steps move (D42). */
const taskInput = z.strictObject({
	taskId: z
		.string()
		.min(1)
		.max(200)
		.describe("The task's id, from getStepTasks"),
	done: z
		.boolean()
		.describe("true to check the task as done, false to uncheck it"),
});

/** The tools, bound to the app's database and data files. They do not use the LLM client. */
export function createAgentTools({
	db,
	dataset,
}: AgentToolDeps): readonly AgentTool[] {
	const graph = buildGraph(dataset.skills);
	const orderData = { graph, prereqs: dataset.prereqs };
	const plan = createPlannerWithoutAi({ db, dataset });
	const name = (skillId: number) => skillName(graph, skillId);
	const tasksById = new Map(dataset.tasks.map((task) => [task.id, task]));

	/**
	 * The path as the agent sees it: steps with names and how many of their
	 * tasks are done (D42), the next step and the progress.
	 */
	function pathView(path: SavedPath) {
		const doneIds = getDoneTaskIdsForPath(db, path.id);
		const steps = path.steps.map((step) => ({
			position: step.position,
			skillId: step.skillId,
			skillName: name(step.skillId),
			fromLevel: step.fromLevel,
			toLevel: step.toLevel,
			hours: step.hours,
			reason: step.reason,
			status: step.status,
			tip: step.tip,
			tasks: taskSummary(step, dataset.tasks, doneIds),
		}));
		const next = nextStep(path);
		return {
			version: path.version,
			weeklyHours: path.weeklyHours,
			steps,
			next:
				next === undefined
					? null
					: { position: next.position, skillName: name(next.skillId) },
			progress: summary(path),
		};
	}

	function describeGoal(goal: Goal) {
		if (goal.kind === "stack") {
			return {
				kind: goal.kind,
				skills: goal.skillIds.map((id) => ({
					skillId: id,
					skillName: name(id),
				})),
			};
		}
		if (goal.kind === "project") {
			return {
				kind: goal.kind,
				description: goal.description,
				skills: goal.skills.map((s) => ({ ...s, skillName: name(s.skillId) })),
			};
		}
		const role = dataset.roles.find((r) => r.id === goal.roleId);
		return { kind: goal.kind, roleId: goal.roleId, roleName: role?.name };
	}

	/** The profile as the agent sees it. The user's name is left out: the agent does not need it. */
	function profileView(profile: Profile) {
		return {
			yearsOfExperience: profile.yearsOfExperience,
			weeklyHours: profile.weeklyHours,
			skills: profile.skills.map((skill) =>
				"skillId" in skill
					? { ...skill, skillName: name(skill.skillId) }
					: skill,
			),
			goal: describeGoal(profile.goal),
			gapChoices: profile.gapChoices.map((choice) => ({
				...choice,
				skillName: name(choice.skillId),
			})),
		};
	}

	/** The newest path and its step for the skill, or why there is none. */
	function findStep(
		session: AgentSession,
		skillId: number,
	): { ok: true; path: SavedPath; step: SavedPath["steps"][number] } | Refused {
		const path = getLatestPath(db, session.profileId);
		if (path === undefined) return refuse("the user has no path yet");
		const step = path.steps.find((s) => s.skillId === skillId);
		if (step === undefined) {
			return refuse(`${name(skillId)} is not in the path`);
		}
		return { ok: true, path, step };
	}

	/** Runs a step change on the newest path and saves it, or says why not. */
	function changeStep(
		session: AgentSession,
		skillId: number,
		edit: (path: SavedPath, position: number) => EditResult<SavedPath>,
		save: (db: Db, path: SavedPath) => SavedPath | undefined,
	): ToolResult {
		const path = getLatestPath(db, session.profileId);
		if (path === undefined) return refuse("the user has no path yet");
		const step = path.steps.find((s) => s.skillId === skillId);
		if (step === undefined)
			return refuse(`${name(skillId)} is not in the path`);
		const edited = edit(path, step.position);
		if (!edited.ok) {
			return { ok: false, kind: edited.kind, reason: edited.reason };
		}
		const saved = save(db, edited.path);
		return saved === undefined
			? refuse("the path no longer exists")
			: { ok: true, path: pathView(saved) };
	}

	/**
	 * Saves a gap choice the rules allow, then plans the path again, keeping
	 * the work done (D26), as the screen does after a gap change, but without
	 * the AI's tips (D43).
	 */
	function changeGap(session: AgentSession, choice: GapChoice): ToolResult {
		const profile = getProfile(db, session.profileId);
		if (profile === undefined) return refuse("the profile does not exist");
		const checked = checkGapChoice(profile, choice, graph);
		if (!checked.ok) return refuse(checked.reason);
		const saved = saveGapChoice(db, profile.id, choice);
		if (saved === undefined) return refuse("the profile does not exist");
		const planned = plan(saved, getLatestPath(db, profile.id));
		if (planned === undefined) return refuse("the profile does not exist");
		if (!planned.ok) return refuse(planned.error);
		return { ok: true, diff: planned.diff, path: pathView(planned.path) };
	}

	return [
		defineTool({
			name: "getProfile",
			description:
				"Read the user's skills with their levels, their goal, their weekly hours, and the skills they added to or removed from their goal.",
			input: noInput,
			run: (_input, session) => {
				const profile = getProfile(db, session.profileId);
				if (profile === undefined) return refuse("the profile does not exist");
				return { ok: true, profile: profileView(profile) };
			},
		}),
		defineTool({
			name: "getPath",
			description:
				"Read the user's newest path: each step with its position, skill, levels, hours, why it is there (goal, prerequisite or added-by-user) and status (todo, in-progress, done or skipped), then the next step and the progress.",
			input: noInput,
			run: (_input, session) => {
				const path = getLatestPath(db, session.profileId);
				if (path === undefined) return refuse("the user has no path yet");
				return { ok: true, path: pathView(path) };
			},
		}),
		defineTool({
			name: "explainStep",
			description:
				"Explain why a step is in the path and why it is at its place: which goal skills it is for, which steps it needs first and which steps need it.",
			input: stepInput,
			run: ({ skillId }, session) => {
				const found = findStep(session, skillId);
				if (!found.ok) return found;
				const explained = explainStep(
					found.path,
					found.step.position,
					orderData,
				);
				return explained === undefined
					? refuse(`${name(skillId)} is not in the path`)
					: { ok: true, explanation: explained };
			},
		}),
		defineTool({
			name: "getStepTasks",
			description:
				"Read a step's tasks: small actions that raise the user's level in the step's skill. Each has an id, what to do, the level it needs, the level it leads to, and a status: done, available, or locked until the tasks before it are done. Also gives the user's current level in the step and how many tasks are done. Some steps have no tasks.",
			input: stepInput,
			run: ({ skillId }, session) => {
				const found = findStep(session, skillId);
				if (!found.ok) return found;
				const { step } = found;
				const doneIds = getDoneTaskIds(db, session.profileId);
				return {
					ok: true,
					step: {
						position: step.position,
						skillId: step.skillId,
						skillName: name(step.skillId),
						fromLevel: step.fromLevel,
						toLevel: step.toLevel,
						status: step.status,
					},
					summary: taskSummary(step, dataset.tasks, doneIds),
					tasks: stepTasks(step, dataset.tasks, doneIds).map((task) => ({
						id: task.id,
						description: task.description,
						requiredLevel: task.requiredLevel,
						unlocksLevel: task.unlocksLevel,
						status: task.status,
					})),
				};
			},
		}),
		defineTool({
			name: "moveStep",
			description:
				"Move a step to another position in the path. Refused if a step would come before a step it needs; then tell the user why.",
			input: stepInput.extend({
				toPosition: z
					.number()
					.int()
					.positive()
					.describe("The position to move the step to, from 1"),
			}),
			run: ({ skillId, toPosition }, session) =>
				changeStep(
					session,
					skillId,
					(path, position) => moveStep(path, position, toPosition, orderData),
					saveStepOrder,
				),
		}),
		defineTool({
			name: "skipStep",
			description:
				"Mark a step skipped. A goal skill is skipped only after the user confirms with the button on the screen; until then it is refused, and you should ask the user to confirm.",
			input: stepInput,
			run: ({ skillId }, session) =>
				changeStep(
					session,
					skillId,
					(path, position) =>
						skipStep(path, position, {
							confirmed: session.confirmedSkips.has(skillId),
							graph,
						}),
					saveStepStatuses,
				),
		}),
		defineTool({
			name: "setTaskDone",
			description:
				"Check a task as done when the user says they did it, or uncheck it when they say they did not. The rules of the task list on the screen apply: a locked task cannot be checked until the tasks before it are done; checking the step's last task marks the step done, and checking a task of a to-do step starts it. Returns whether anything changed, and the step's status before and after.",
			input: taskInput,
			run: ({ taskId, done }, session) => {
				const path = getLatestPath(db, session.profileId);
				if (path === undefined) return refuse("the user has no path yet");
				const task = tasksById.get(taskId);
				if (task === undefined) {
					return refuse(
						`there is no task ${taskId}: use a task id from getStepTasks`,
					);
				}
				const doneBefore = getDoneTaskIds(db, session.profileId);
				const changed = changeTask(path, task, dataset.tasks, doneBefore, done);
				if (!changed.ok) return refuse(changed.reason);
				const before = path.steps.find((s) => s.position === changed.position);
				const saved = saveTaskChange(
					db,
					{ profileId: session.profileId, taskId, done },
					changed.path,
				);
				const after = saved?.steps.find((s) => s.position === changed.position);
				if (before === undefined || after === undefined) {
					return refuse("the path no longer exists");
				}
				return {
					ok: true,
					// Setting a task to what it already is changes nothing.
					changed: doneBefore.has(taskId) !== done,
					task: {
						id: task.id,
						skillId: task.skillId,
						description: task.description,
						done,
					},
					step: {
						position: after.position,
						skillId: after.skillId,
						skillName: name(after.skillId),
						statusBefore: before.status,
						status: after.status,
					},
					summary: taskSummary(after, dataset.tasks, changed.doneIds),
				};
			},
		}),
		defineTool({
			name: "addSkillToGoal",
			description:
				"Add a skill to the user's goal, then plan the path again without AI tips: done work is kept, but the order is built again, skipped steps come back as todo and shortened steps get their full hours. Returns what changed in the path.",
			input: z.strictObject({
				skillId: field.skillId.describe("The skill's id in the skill graph"),
				targetLevel: field.level
					.default(defaultTargetLevel)
					.describe("The level to reach: 1 basics, 3 works alone, 5 expert"),
			}),
			run: ({ skillId, targetLevel }, session) =>
				changeGap(session, { choice: "add", skillId, targetLevel }),
		}),
		defineTool({
			name: "removeSkillFromGoal",
			description:
				"Remove a skill from the user's goal, with the prerequisites only it needed, then plan the path again without AI tips: done work is kept, but the order is built again, skipped steps come back as todo and shortened steps get their full hours. Returns what changed in the path.",
			input: z.strictObject({
				skillId: field.skillId.describe("The skill's id in the skill graph"),
			}),
			run: ({ skillId }, session) =>
				changeGap(session, { choice: "remove", skillId }),
		}),
	];
}
