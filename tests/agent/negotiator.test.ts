import { describe, expect, it } from "vitest";
import {
	createNegotiator,
	fallbackReply,
	maxAgentSteps,
	type NegotiateRequest,
} from "../../src/agent/negotiator.js";
import { type CoachTurn, maxChatText } from "../../src/api/schemas.js";
import { openDatabase } from "../../src/db/client.js";
import { getLatestPath } from "../../src/db/paths.js";
import { createProfile } from "../../src/db/profiles.js";
import type { Dataset } from "../../src/domain/data.js";
import type { LlmError } from "../../src/llm/client.js";
import {
	type AgentScript,
	createFakeClient,
	type FakeReply,
} from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";
import { createPlanner } from "../../src/planner.js";

const dataset = loadDataset();

/**
 * A profile whose path is Git, DevOps, Linux, Docker, Kubernetes, and a
 * negotiator whose model follows these replies. Docker needs Linux,
 * Kubernetes needs DevOps (its parent) and Docker.
 */
async function setup(first: FakeReply, ...rest: FakeReply[]) {
	return setupWith(dataset, first, ...rest);
}

/** As setup, with other data files, such as a task changed for a test. */
async function setupWith(
	dataset: Dataset,
	first: FakeReply,
	...rest: FakeReply[]
) {
	const db = openDatabase(":memory:");
	const llm = createFakeClient(first, ...rest);
	const profile = createProfile(db, {
		name: "Sam",
		yearsOfExperience: 2,
		weeklyHours: 10,
		skills: [],
		goal: { kind: "stack", skillIds: [88, 13, 204, 233] },
	});
	await createPlanner({ db, dataset, llm })(profile, "start-over");
	const negotiate = createNegotiator({ db, dataset, llm });
	const ask = (message: string, patch: Partial<NegotiateRequest> = {}) =>
		negotiate({
			profileId: profile.id,
			message,
			history: [],
			confirmedSkips: [],
			...patch,
		});
	const order = () =>
		getLatestPath(db, profile.id)?.steps.map(
			(s) => `${dataset.skillsById.get(s.skillId)?.name}:${s.status}`,
		);
	return { db, llm, profile, ask, order };
}

const agent = (script: AgentScript): FakeReply => ({ agent: script });

/** Saved turns (D36): the user's words, and the coach's answers, by AI or the fallback. */
const you = (text: string): CoachTurn => ({ role: "user", text });
const coach = (reply: string, source: "ai" | "fallback" = "ai"): CoachTurn => ({
	role: "assistant",
	answer: {
		reply,
		changes: [],
		confirmSkips: [],
		meta:
			source === "ai"
				? { source: "ai" }
				: { source: "fallback", note: "AI coach not available right now" },
	},
});
const asIs = [
	"Git:todo",
	"DevOps:todo",
	"Linux:todo",
	"Docker:todo",
	"Kubernetes:todo",
];

describe("createNegotiator (D30)", () => {
	it("gives the model the rules, the skill list, the tools, the chat and a step limit", async () => {
		const { llm, ask } = await setup(agent({ reply: "Hi." }));

		await ask("Why is Docker before Kubernetes?", {
			history: [coach("Welcome back."), you("Hi"), coach("Hello!")],
		});

		const request = llm.agentRequests[0];
		expect(request).toMatchObject({
			feature: "negotiator",
			maxSteps: maxAgentSteps,
			tools: [
				"getProfile",
				"getPath",
				"explainStep",
				"getStepTasks",
				"moveStep",
				"skipStep",
				"setTaskDone",
				"addSkillToGoal",
				"removeSkillFromGoal",
			],
			// The chat starts with the user's turn, as the model expects.
			messages: [
				{ role: "user", text: "Hi" },
				{ role: "assistant", text: "Hello!" },
				{ role: "user", text: "Why is Docker before Kubernetes?" },
			],
		});
		for (const rule of [
			"Change the goal first",
			"Be honest and short",
			"Argue with reasons from the skill graph and the prerequisites",
			"When the user has a good point, agree",
			"Never say you changed something unless the tool returned ok: true",
			"the tasks inside each step",
			"pick an available task of the next step",
			"Check a task with setTaskDone only when the user says they did it, and uncheck it when they say they did not",
			"A locked task needs the tasks before it",
			"13: Docker",
			"88: Kubernetes",
		]) {
			expect(request?.system).toContain(rule);
		}
		expect(request?.system).not.toContain("Sam");
	});

	it("sends only the last six turns", async () => {
		const { llm, ask } = await setup(agent({ reply: "Hi." }));
		const history = Array.from({ length: 8 }, (_, i) => ({
			role: "user" as const,
			text: `turn ${i}`,
		}));

		await ask("Now?", { history });

		expect(llm.agentRequests[0]?.messages.map((m) => m.text)).toEqual([
			"turn 2",
			"turn 3",
			"turn 4",
			"turn 5",
			"turn 6",
			"turn 7",
			"Now?",
		]);
	});

	it("leaves out fallback answers and the messages they answered (D36)", async () => {
		const { llm, ask } = await setup(agent({ reply: "Hi." }));

		await ask("And now?", {
			history: [
				you("Hi"),
				coach(fallbackReply, "fallback"),
				you("Hello?"),
				coach("Hello!"),
				you("Why Docker?"),
				coach(fallbackReply, "fallback"),
			],
		});

		expect(llm.agentRequests[0]?.messages).toEqual([
			{ role: "user", text: "Hello?" },
			{ role: "assistant", text: "Hello!" },
			{ role: "user", text: "And now?" },
		]);
	});

	it("explains a refused move and changes nothing", async () => {
		const reply =
			"Kubernetes runs Docker containers and sits under DevOps, so it needs both first.";
		const { llm, ask, order } = await setup(
			agent({
				calls: [
					{ tool: "getPath", input: {} },
					{ tool: "moveStep", input: { skillId: 88, toPosition: 2 } },
				],
				reply,
			}),
		);

		const answer = await ask("Put Kubernetes second, I want it sooner.");

		expect(answer).toEqual({
			reply,
			changes: [],
			confirmSkips: [],
			meta: { source: "ai" },
		});
		expect(llm.toolCalls[1]?.output).toEqual({
			ok: false,
			kind: "breaks-order",
			reason: "Kubernetes needs DevOps and Docker first",
		});
		expect(order()).toEqual(asIs);
	});

	it("lists the changes tools made, written by code", async () => {
		const { ask, order } = await setup(
			agent({
				// The goal first: a goal change builds the order again.
				calls: [
					{ tool: "addSkillToGoal", input: { skillId: 97 } },
					{ tool: "moveStep", input: { skillId: 233, toPosition: 6 } },
					{ tool: "skipStep", input: { skillId: 177 } },
				],
				reply: "Done: Bash is added, Git is last and DevOps is skipped.",
			}),
		);

		const answer = await ask("Add Bash, put Git last, and skip DevOps.");

		expect(answer.changes).toEqual([
			{
				tool: "addSkillToGoal",
				skillId: 97,
				skillName: "Bash",
				summary: "Added Bash to your goal at level 3",
			},
			{
				tool: "moveStep",
				skillId: 233,
				skillName: "Git",
				summary: "Moved Git to step 6",
			},
			{
				tool: "skipStep",
				skillId: 177,
				skillName: "DevOps",
				summary: "Skipped DevOps",
			},
		]);
		expect(order()).toContain("Bash:todo");
		expect(order()).toContain("DevOps:skipped");
		expect(order()?.at(-1)).toBe("Git:todo");
	});

	it("lists no change for a refused call or bad input", async () => {
		const { ask, llm } = await setup(
			agent({
				calls: [
					{ tool: "skipStep", input: { skillId: 204 } },
					{ tool: "moveStep", input: { skillId: "Git", toPosition: 5 } },
					{ tool: "addSkillToGoal", input: { skillId: 999 } },
				],
				reply: "Linux is a goal skill: press the button to confirm.",
			}),
		);

		const answer = await ask("Skip Linux and move Git.");

		expect(answer.changes).toEqual([]);
		expect(llm.toolCalls.map((c) => c.output)).toMatchObject([
			{
				ok: false,
				reason: expect.stringContaining("only after the user confirms"),
			},
			{ ok: false, reason: expect.stringMatching(/^bad input for moveStep/) },
			{ ok: false, reason: "skill 999 does not exist" },
		]);
	});

	it("skips a goal skill the user confirmed with the button", async () => {
		const { ask, order } = await setup(
			agent({
				calls: [{ tool: "skipStep", input: { skillId: 204 } }],
				reply: "Linux is skipped.",
			}),
		);

		const answer = await ask("Yes, skip Linux.", { confirmedSkips: [204] });

		expect(answer.changes).toMatchObject([{ summary: "Skipped Linux" }]);
		expect(answer.confirmSkips).toEqual([]);
		expect(order()).toContain("Linux:skipped");
	});

	it("lists each goal skip the rules refused until the user confirms, once, in order (D32)", async () => {
		const { ask, order } = await setup(
			agent({
				calls: [
					{ tool: "skipStep", input: { skillId: 204 } },
					// Refused for another reason: Bash is not in the path.
					{ tool: "skipStep", input: { skillId: 97 } },
					{ tool: "skipStep", input: { skillId: 13 } },
					{ tool: "skipStep", input: { skillId: 204 } },
				],
				reply:
					"Linux and Docker are goal skills: press the buttons to confirm.",
			}),
		);

		const answer = await ask("Skip Linux, Bash and Docker.");

		expect(answer.confirmSkips).toEqual([
			{ skillId: 204, skillName: "Linux" },
			{ skillId: 13, skillName: "Docker" },
		]);
		expect(answer.changes).toEqual([]);
		expect(order()).toEqual(asIs);
	});

	it("lists no skip to confirm for a prerequisite, which skips at once, or a refused move", async () => {
		const { ask } = await setup(
			agent({
				calls: [
					{ tool: "skipStep", input: { skillId: 177 } },
					{ tool: "moveStep", input: { skillId: 88, toPosition: 1 } },
				],
				reply: "DevOps is skipped. Kubernetes needs Docker first.",
			}),
		);

		const answer = await ask("Skip DevOps, and do Kubernetes first.");

		expect(answer.changes).toMatchObject([{ summary: "Skipped DevOps" }]);
		expect(answer.confirmSkips).toEqual([]);
	});

	it("drops a skip to confirm when the skill then leaves the goal, not when it moves", async () => {
		const { ask, order } = await setup(
			agent({
				calls: [
					{ tool: "skipStep", input: { skillId: 233 } },
					{ tool: "moveStep", input: { skillId: 233, toPosition: 5 } },
					{ tool: "skipStep", input: { skillId: 13 } },
					{ tool: "removeSkillFromGoal", input: { skillId: 13 } },
				],
				reply: "Git is last. Docker is out of your goal.",
			}),
		);

		const answer = await ask("Skip Git and Docker.");

		expect(answer.confirmSkips).toEqual([{ skillId: 233, skillName: "Git" }]);
		expect(answer.changes.map((change) => change.tool)).toEqual([
			"moveStep",
			"removeSkillFromGoal",
		]);
		expect(order()?.some((step) => step.startsWith("Docker:"))).toBe(false);
	});

	it("lists checked and unchecked tasks, written by code, with the step's new status (D42)", async () => {
		const description = (id: string) =>
			dataset.tasks.find((task) => task.id === id)?.description;
		const { ask, order } = await setup(
			agent({
				calls: [
					{
						tool: "setTaskDone",
						input: { taskId: "docker-write-dockerfile", done: true },
					},
					{
						tool: "setTaskDone",
						input: { taskId: "devops-map-release-steps", done: true },
					},
					{
						tool: "setTaskDone",
						input: { taskId: "devops-automate-tests-on-push", done: true },
					},
					{
						tool: "setTaskDone",
						input: { taskId: "docker-write-dockerfile", done: false },
					},
				],
				reply: "DevOps is done. I unchecked the Dockerfile task.",
			}),
		);

		const answer = await ask(
			"I did both DevOps tasks, but not the Dockerfile.",
		);

		expect(answer.changes).toEqual([
			{
				tool: "setTaskDone",
				skillId: 13,
				skillName: "Docker",
				summary:
					"Checked the Docker task: Write a Dockerfile for a small Node.js app and run it locally. Docker is now in progress.",
			},
			{
				tool: "setTaskDone",
				skillId: 177,
				skillName: "DevOps",
				summary: `Checked the DevOps task: ${description("devops-map-release-steps")} DevOps is now in progress.`,
			},
			{
				tool: "setTaskDone",
				skillId: 177,
				skillName: "DevOps",
				summary: `Checked the DevOps task: ${description("devops-automate-tests-on-push")} DevOps is now done.`,
			},
			{
				tool: "setTaskDone",
				skillId: 13,
				skillName: "Docker",
				// A step in progress stays so: no new status to tell.
				summary:
					"Unchecked the Docker task: Write a Dockerfile for a small Node.js app and run it locally.",
			},
		]);
		expect(order()).toEqual([
			"Git:todo",
			"DevOps:done",
			"Linux:todo",
			"Docker:in-progress",
			"Kubernetes:todo",
		]);
	});

	it("makes a task's text a sentence in the change line, if the data has no full stop (D42)", async () => {
		const tasks = dataset.tasks.map((task) =>
			task.id === "docker-write-dockerfile"
				? { ...task, description: "Write a Dockerfile" }
				: task,
		);
		const { ask } = await setupWith(
			{ ...dataset, tasks },
			agent({
				calls: [
					{
						tool: "setTaskDone",
						input: { taskId: "docker-write-dockerfile", done: true },
					},
				],
				reply: "Checked.",
			}),
		);

		const answer = await ask("I wrote the Dockerfile.");

		expect(answer.changes.map((change) => change.summary)).toEqual([
			"Checked the Docker task: Write a Dockerfile. Docker is now in progress.",
		]);
	});

	it("lists no change for a task already as asked, a locked task or an unknown one (D42)", async () => {
		const { ask, llm, order } = await setup(
			agent({
				calls: [
					{ tool: "getStepTasks", input: { skillId: 13 } },
					{
						tool: "setTaskDone",
						input: { taskId: "docker-run-official-image", done: false },
					},
					{
						tool: "setTaskDone",
						input: { taskId: "docker-persist-with-volume", done: true },
					},
					{
						tool: "setTaskDone",
						input: { taskId: "docker-fly-to-mars", done: true },
					},
				],
				reply: "The volume task needs Docker level 2 first.",
			}),
		);

		const answer = await ask("I added a volume, and I never ran an image.");

		expect(answer.changes).toEqual([]);
		expect(llm.toolCalls.map((call) => call.output)).toMatchObject([
			{ ok: true, summary: { done: 0, total: 4 } },
			{ ok: true, changed: false },
			{ ok: false, reason: expect.stringContaining("needs Docker level 2") },
			{ ok: false, reason: expect.stringContaining("there is no task") },
		]);
		expect(order()).toEqual(asIs);
	});

	it("tidies the reply and cuts a long one", async () => {
		const long = "word ".repeat(1000);
		const tidy = await setup(agent({ reply: "  Fine,\n\n  thanks.  " }));
		const cut = await setup(agent({ reply: long }));

		expect((await tidy.ask("Hi")).reply).toBe("Fine, thanks.");
		expect((await cut.ask("Hi")).reply).toHaveLength(maxChatText - 1);
	});
});

describe("when the AI fails (D30)", () => {
	it("says what still works without it: the buttons and the task list (D42)", () => {
		expect(fallbackReply).toBe(
			"The AI coach is not available right now. You can still move or skip steps with the buttons, and check tasks in the Path tab.",
		);
	});

	const everyError: LlmError[] = [
		{ kind: "timeout" },
		{ kind: "rate-limit" },
		{ kind: "provider-down" },
		{ kind: "invalid-output", detail: "no text" },
		{ kind: "circuit-open" },
		{ kind: "disabled" },
		{ kind: "rejected", status: 401 },
	];

	it.each(everyError)(
		"$kind: gives the fallback reply, and the path stays as it was",
		async (error) => {
			const { ask, order } = await setup({ error });

			expect(await ask("Why Docker first?")).toEqual({
				reply: fallbackReply,
				changes: [],
				confirmSkips: [],
				meta: { source: "fallback", note: "AI coach not available right now" },
			});
			expect(order()).toEqual(asIs);
		},
	);

	it("lists no skip to confirm in a fallback: the model never asked the user", async () => {
		const { ask } = await setup(
			agent({
				calls: [{ tool: "skipStep", input: { skillId: 204 } }],
				error: { kind: "timeout" },
			}),
		);

		const answer = await ask("Skip Linux.");

		expect(answer.reply).toBe(fallbackReply);
		expect(answer.confirmSkips).toEqual([]);
	});

	it("gives the fallback for an empty reply", async () => {
		const { ask } = await setup(agent({ reply: "  \n " }));

		expect((await ask("Hi")).meta.source).toBe("fallback");
	});

	it("still lists a change a tool made before the AI failed", async () => {
		const { ask, order } = await setup(
			agent({
				calls: [{ tool: "moveStep", input: { skillId: 233, toPosition: 5 } }],
				error: { kind: "timeout" },
			}),
		);

		const answer = await ask("Move Git to the end.");

		expect(answer).toEqual({
			reply: fallbackReply,
			changes: [
				{
					tool: "moveStep",
					skillId: 233,
					skillName: "Git",
					summary: "Moved Git to step 5",
				},
			],
			confirmSkips: [],
			meta: { source: "fallback", note: "AI coach not available right now" },
		});
		expect(order()?.at(-1)).toBe("Git:todo");
	});
});
