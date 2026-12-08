import { z } from "zod";
import type { Db } from "../db/client.js";
import { getLatestPath, saveStepOrder, saveStepStatuses } from "../db/paths.js";
import { getProfile, saveGapChoice } from "../db/profiles.js";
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
import type { LlmClient } from "../llm/client.js";
import { createPlanner } from "../planner.js";

// The path negotiator's tools (D29). Each one parses the model's input with
// Zod and calls the same domain functions as the screen's buttons (D28), so
// the agent can do nothing a button would refuse.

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
	/** Parses the model's input, then runs the tool. Bad input is refused, not thrown. */
	readonly run: (input: unknown, session: AgentSession) => Promise<ToolResult>;
};

export type AgentToolDeps = { db: Db; dataset: Dataset; llm: LlmClient };

/** A tool whose input is parsed with its schema before `run` sees it. */
function defineTool<S extends z.ZodType>(tool: {
	name: string;
	description: string;
	input: S;
	run: (
		input: z.infer<S>,
		session: AgentSession,
	) => ToolResult | Promise<ToolResult>;
}): AgentTool {
	return {
		name: tool.name,
		description: tool.description,
		input: tool.input,
		async run(input, session) {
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

const refuse = (reason: string): ToolResult => ({ ok: false, reason });

const noInput = z.strictObject({});
const stepInput = z.strictObject({
	skillId: field.skillId.describe("The step's skill id, from getPath"),
});

/** The tools, bound to the app's database, data files and LLM client. */
export function createAgentTools({
	db,
	dataset,
	llm,
}: AgentToolDeps): readonly AgentTool[] {
	const graph = buildGraph(dataset.skills);
	const orderData = { graph, prereqs: dataset.prereqs };
	const plan = createPlanner({ db, dataset, llm });
	const name = (skillId: number) => skillName(graph, skillId);

	/** The path as the agent sees it: steps with names, the next step and the progress. */
	function pathView(path: SavedPath) {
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
	 * the work done (D26), as the screen does after a gap change.
	 */
	async function changeGap(
		session: AgentSession,
		choice: GapChoice,
	): Promise<ToolResult> {
		const profile = getProfile(db, session.profileId);
		if (profile === undefined) return refuse("the profile does not exist");
		const checked = checkGapChoice(profile, choice, graph);
		if (!checked.ok) return refuse(checked.reason);
		const saved = saveGapChoice(db, profile.id, choice);
		if (saved === undefined) return refuse("the profile does not exist");
		const planned = await plan(saved, getLatestPath(db, profile.id));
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
				const path = getLatestPath(db, session.profileId);
				if (path === undefined) return refuse("the user has no path yet");
				const step = path.steps.find((s) => s.skillId === skillId);
				const explained =
					step === undefined
						? undefined
						: explainStep(path, step.position, orderData);
				return explained === undefined
					? refuse(`${name(skillId)} is not in the path`)
					: { ok: true, explanation: explained };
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
			name: "addSkillToGoal",
			description:
				"Add a skill to the user's goal, then plan the path again: done work is kept, but the order is built again and skipped steps come back as todo. Returns what changed in the path.",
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
				"Remove a skill from the user's goal, with the prerequisites only it needed, then plan the path again: done work is kept, but the order is built again and skipped steps come back as todo. Returns what changed in the path.",
			input: z.strictObject({
				skillId: field.skillId.describe("The skill's id in the skill graph"),
			}),
			run: ({ skillId }, session) =>
				changeGap(session, { choice: "remove", skillId }),
		}),
	];
}
