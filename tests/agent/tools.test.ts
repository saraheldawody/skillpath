import { describe, expect, it } from "vitest";
import {
	type AgentTool,
	createAgentTools,
	type ToolResult,
} from "../../src/agent/tools.js";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { getLatestPath, saveStepStatuses } from "../../src/db/paths.js";
import { createProfile, getProfile } from "../../src/db/profiles.js";
import { getDoneTaskIds } from "../../src/db/tasks.js";
import type { NewProfile } from "../../src/domain/profile.js";
import {
	createFakeClient,
	type FakeClient,
} from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";
import { createPlanner } from "../../src/planner.js";

const dataset = loadDataset();

type Step = { position: number; skillName: string; status: string };
type PathView = { version: number; steps: Step[] };

/**
 * A profile whose path is Git, DevOps, Linux, Docker, Kubernetes (all goal
 * skills but DevOps, a prerequisite). Docker needs Linux, Kubernetes needs
 * DevOps (its parent) and Docker.
 */
async function setup(
	patch: Partial<NewProfile> = {},
	build = true,
	llm: FakeClient = createFakeClient({ error: { kind: "disabled" } }),
) {
	const db = openDatabase(":memory:");
	const profile = createProfile(db, {
		name: "Sam",
		yearsOfExperience: 2,
		weeklyHours: 10,
		skills: [],
		goal: { kind: "stack", skillIds: [88, 13, 204, 233] },
		...patch,
	});
	if (build) await createPlanner({ db, dataset, llm })(profile, "start-over");
	const tools = createAgentTools({ db, dataset, llm });
	const tool = (name: string): AgentTool => {
		const found = tools.find((t) => t.name === name);
		if (found === undefined) throw new Error(`no tool ${name}`);
		return found;
	};
	const run = (name: string, input: unknown, confirmed: number[] = []) =>
		tool(name).run(input, {
			profileId: profile.id,
			confirmedSkips: new Set(confirmed),
		});
	const saved = () => getLatestPath(db, profile.id);
	return { db, llm, profile, tools, run, saved };
}

/** The result's path, failing the test if the tool refused. */
function pathOf(result: ToolResult): PathView {
	if (!result.ok) throw new Error(result.reason);
	return result.path as PathView;
}

const names = (path: PathView | undefined) =>
	path?.steps.map((s) => s.skillName);
const order = (path: { steps: { skillId: number }[] } | undefined) =>
	path?.steps.map((s) => dataset.skillsById.get(s.skillId)?.name);

describe("createAgentTools (D29)", () => {
	it("gives the seven tools of the brief and the two task tools (D42), each with a description and an input schema", async () => {
		const { tools } = await setup();

		expect(tools.map((t) => t.name)).toEqual([
			"getProfile",
			"getPath",
			"explainStep",
			"getStepTasks",
			"moveStep",
			"skipStep",
			"setTaskDone",
			"addSkillToGoal",
			"removeSkillFromGoal",
		]);
		for (const t of tools) {
			expect(t.description.length).toBeGreaterThan(20);
			expect(t.input.safeParse({}).success).toBe(
				["getProfile", "getPath"].includes(t.name),
			);
		}
	});

	it("runs each tool at once, without waiting, so a run that times out cannot stop one halfway (D43)", async () => {
		const { tools, profile } = await setup();
		// Input each tool takes, so its own code runs, not only the input check.
		const inputs: Record<string, unknown> = {
			getProfile: {},
			getPath: {},
			explainStep: { skillId: 13 },
			getStepTasks: { skillId: 13 },
			moveStep: { skillId: 233, toPosition: 2 },
			skipStep: { skillId: 177 },
			setTaskDone: { taskId: "no-such-task", done: true },
			addSkillToGoal: { skillId: 97 },
			removeSkillFromGoal: { skillId: 88 },
		};
		const session = {
			profileId: profile.id,
			confirmedSkips: new Set<number>(),
		};

		for (const t of tools) {
			const result = t.run(inputs[t.name], session);
			expect(result, t.name).not.toBeInstanceOf(Promise);
			expect(!result.ok && result.reason.startsWith("bad input"), t.name).toBe(
				false,
			);
		}
	});

	it("refuses bad input without changing anything, and has no field for a profile", async () => {
		const { run, saved } = await setup();
		const before = saved();

		for (const input of [
			{},
			{ skillId: "88", toPosition: 1 },
			{ skillId: 88, toPosition: 0 },
			{ skillId: 233, toPosition: 5, profileId: "someone-else" },
			null,
		]) {
			const result = await run("moveStep", input);
			expect(result.ok).toBe(false);
			expect(!result.ok && result.reason).toMatch(/^bad input for moveStep: /);
		}
		expect(saved()).toEqual(before);
	});

	it("refuses a profile id given to the reading tools", async () => {
		const { run } = await setup();

		for (const name of ["getProfile", "getPath"]) {
			const result = await run(name, { profileId: "someone-else" });
			expect(!result.ok && result.reason).toMatch(`bad input for ${name}: `);
		}
		const tasks = await run("getStepTasks", {
			skillId: 13,
			profileId: "someone-else",
		});
		expect(!tasks.ok && tasks.reason).toMatch("bad input for getStepTasks: ");
	});
});

describe("getProfile", () => {
	it("gives the skills, goal and gap choices with names, and leaves out the user's name", async () => {
		const { run, db, profile } = await setup({
			skills: [
				{ skillId: 26, level: 3 },
				{ customName: "Ansible", level: 2 },
			],
			goal: { kind: "role", roleId: "devops" },
		});
		await run("addSkillToGoal", { skillId: 97, targetLevel: 4 });

		const result = await run("getProfile", {});

		expect(result).toEqual({
			ok: true,
			profile: {
				yearsOfExperience: 2,
				weeklyHours: 10,
				skills: [
					{ skillId: 26, level: 3, skillName: "TypeScript" },
					{ customName: "Ansible", level: 2 },
				],
				goal: { kind: "role", roleId: "devops", roleName: "DevOps Engineer" },
				gapChoices: [
					{ choice: "add", skillId: 97, targetLevel: 4, skillName: "Bash" },
				],
			},
		});
		expect(JSON.stringify(result)).not.toContain(
			getProfile(db, profile.id)?.name,
		);
	});

	it("names the skills of a stack or project goal", async () => {
		const stack = await setup({ goal: { kind: "stack", skillIds: [13] } });
		const project = await setup({
			goal: {
				kind: "project",
				description: "A chat app",
				skills: [{ skillId: 13, level: 4 }],
			},
		});

		expect(await stack.run("getProfile", {})).toMatchObject({
			profile: {
				goal: { kind: "stack", skills: [{ skillId: 13, skillName: "Docker" }] },
			},
		});
		expect(await project.run("getProfile", {})).toMatchObject({
			profile: {
				goal: {
					kind: "project",
					description: "A chat app",
					skills: [{ skillId: 13, level: 4, skillName: "Docker" }],
				},
			},
		});
	});
});

describe("getPath", () => {
	it("gives the steps with names, the next step and the progress", async () => {
		const { run } = await setup();

		const result = await run("getPath", {});

		expect(names(pathOf(result))).toEqual([
			"Git",
			"DevOps",
			"Linux",
			"Docker",
			"Kubernetes",
		]);
		expect(result).toMatchObject({
			path: {
				version: 1,
				weeklyHours: 10,
				next: { position: 1, skillName: "Git" },
				progress: { percentDone: 0 },
			},
		});
		expect(pathOf(result).steps[1]).toEqual({
			position: 2,
			skillId: 177,
			skillName: "DevOps",
			fromLevel: 0,
			toLevel: 2,
			hours: 16,
			reason: "prerequisite",
			status: "todo",
			tip: null,
			tasks: { done: 0, total: 2, percent: 0, currentLevel: 1 },
		});
	});

	it("counts each step's done tasks, so progress shows without reading every step (D42)", async () => {
		const { run } = await setup();

		await run("setTaskDone", { taskId: "docker-write-dockerfile", done: true });
		const docker = pathOf(await run("getPath", {})).steps[3];

		expect(docker).toMatchObject({
			skillName: "Docker",
			status: "in-progress",
			tasks: { done: 1, total: 4, percent: 25, currentLevel: 1 },
		});
	});

	it("says when the user has no path yet, as do the step tools", async () => {
		const { run } = await setup({}, false);

		for (const [name, input] of [
			["getPath", {}],
			["explainStep", { skillId: 13 }],
			["moveStep", { skillId: 13, toPosition: 1 }],
			["skipStep", { skillId: 13 }],
			["getStepTasks", { skillId: 13 }],
			["setTaskDone", { taskId: "docker-write-dockerfile", done: true }],
		] as const) {
			expect(await run(name, input)).toEqual({
				ok: false,
				reason: "the user has no path yet",
			});
		}
	});
});

describe("explainStep", () => {
	it("explains a step by its skill id", async () => {
		const { run } = await setup();

		expect(await run("explainStep", { skillId: 13 })).toMatchObject({
			ok: true,
			explanation: {
				position: 4,
				skillName: "Docker",
				needsFirst: ["Linux"],
				unlocks: ["Kubernetes"],
				whyHere:
					"It comes after Linux, which it needs, and before Kubernetes, which needs it.",
			},
		});
	});

	it("refuses a skill that is not in the path", async () => {
		const { run } = await setup();

		expect(await run("explainStep", { skillId: 97 })).toEqual({
			ok: false,
			reason: "Bash is not in the path",
		});
		expect(await run("explainStep", { skillId: 999 })).toEqual({
			ok: false,
			reason: "skill 999 is not in the path",
		});
	});
});

describe("moveStep", () => {
	it("moves a step, saves the order and gives the new path", async () => {
		const { run, saved } = await setup();

		const result = await run("moveStep", { skillId: 233, toPosition: 5 });

		const expected = ["DevOps", "Linux", "Docker", "Kubernetes", "Git"];
		expect(names(pathOf(result))).toEqual(expected);
		expect(order(saved())).toEqual(expected);
		expect(saved()?.version).toBe(1);
	});

	it("refuses to put a skill before its prerequisite, and saves nothing", async () => {
		const { run, saved } = await setup();
		const before = saved();

		const result = await run("moveStep", { skillId: 88, toPosition: 2 });

		expect(result).toEqual({
			ok: false,
			kind: "breaks-order",
			reason: "Kubernetes needs DevOps and Docker first",
		});
		expect(saved()).toEqual(before);
	});

	it("refuses a skill that is not in the path, and a place outside it", async () => {
		const { run } = await setup();

		expect(await run("moveStep", { skillId: 97, toPosition: 1 })).toEqual({
			ok: false,
			reason: "Bash is not in the path",
		});
		expect(await run("moveStep", { skillId: 13, toPosition: 6 })).toMatchObject(
			{ ok: false, reason: expect.stringContaining("cannot move to 6") },
		);
	});
});

describe("skipStep", () => {
	it("refuses a goal skill until the user confirms it on the screen", async () => {
		const { run, saved } = await setup();

		const asked = await run("skipStep", { skillId: 204 });
		const otherConfirmed = await run("skipStep", { skillId: 204 }, [13]);
		const confirmed = await run("skipStep", { skillId: 204 }, [204]);

		expect(asked).toEqual({
			ok: false,
			kind: "needs-confirmation",
			reason: "Linux is a goal skill: skip it only after the user confirms",
		});
		expect(otherConfirmed.ok).toBe(false);
		expect(pathOf(confirmed).steps[2]).toMatchObject({
			skillName: "Linux",
			status: "skipped",
		});
		expect(saved()?.steps[2]?.status).toBe("skipped");
	});

	it("gives the model no way to confirm by itself", async () => {
		const { run, saved } = await setup();

		const result = await run("skipStep", { skillId: 204, confirmed: true });

		expect(!result.ok && result.reason).toMatch(/^bad input for skipStep: /);
		expect(saved()?.steps[2]?.status).toBe("todo");
	});

	it("skips a prerequisite at once", async () => {
		const { run } = await setup();

		const result = await run("skipStep", { skillId: 177 });

		expect(pathOf(result).steps[1]).toMatchObject({
			skillName: "DevOps",
			status: "skipped",
		});
		// Git 12 + Linux 24 + Docker 24 + Kubernetes 45; DevOps's 16 are skipped.
		expect(result).toMatchObject({
			path: { progress: { hoursLeft: 105 } },
		});
	});
});

describe("the tools and the screen's buttons share their rules (D28)", () => {
	it("gives the same reasons and kinds as the routes for a refused move and skip", async () => {
		const { db, llm, run, saved } = await setup();
		const app = buildApp({ db, dataset, llm });
		const pathId = saved()?.id;

		const routeMove = await app.inject({
			method: "POST",
			url: `/paths/${pathId}/steps/5/move`,
			body: { to: 2 },
		});
		const routeSkip = await app.inject({
			method: "POST",
			url: `/paths/${pathId}/steps/3/skip`,
		});
		await app.close();

		expect(routeMove.statusCode).toBe(409);
		expect(await run("moveStep", { skillId: 88, toPosition: 2 })).toEqual({
			ok: false,
			kind: routeMove.json().kind,
			reason: routeMove.json().message,
		});
		expect(routeSkip.statusCode).toBe(409);
		expect(await run("skipStep", { skillId: 204 })).toEqual({
			ok: false,
			kind: routeSkip.json().kind,
			reason: routeSkip.json().message,
		});
	});
});

describe("getStepTasks (D42)", () => {
	it("lists a step's tasks in order with their status, the level and the count", async () => {
		const { run } = await setup();
		await run("setTaskDone", {
			taskId: "docker-run-official-image",
			done: true,
		});

		const result = await run("getStepTasks", { skillId: 13 });

		expect(result).toEqual({
			ok: true,
			step: {
				position: 4,
				skillId: 13,
				skillName: "Docker",
				fromLevel: 0,
				toLevel: 3,
				status: "in-progress",
			},
			summary: { done: 1, total: 4, percent: 25, currentLevel: 1 },
			tasks: [
				{
					id: "docker-run-official-image",
					description:
						"Run a database container from an official image, map its port, and connect to it from your machine.",
					requiredLevel: 1,
					unlocksLevel: 2,
					status: "done",
				},
				expect.objectContaining({
					id: "docker-write-dockerfile",
					status: "available",
				}),
				expect.objectContaining({
					id: "docker-compose-app-and-db",
					status: "locked",
				}),
				expect.objectContaining({
					id: "docker-persist-with-volume",
					requiredLevel: 2,
					status: "locked",
				}),
			],
		});
	});

	it("starts at the level the user has, and counts it", async () => {
		const { run } = await setup({ skills: [{ skillId: 13, level: 2 }] });

		const result = await run("getStepTasks", { skillId: 13 });

		expect(result).toMatchObject({
			step: { skillName: "Docker", fromLevel: 2, toLevel: 3 },
			summary: { done: 0, total: 2, percent: 0, currentLevel: 2 },
			tasks: [
				{ id: "docker-compose-app-and-db", status: "available" },
				{ id: "docker-persist-with-volume", status: "available" },
			],
		});
	});

	it("refuses a skill that is not in the path", async () => {
		const { run } = await setup();

		expect(await run("getStepTasks", { skillId: 97 })).toEqual({
			ok: false,
			reason: "Bash is not in the path",
		});
	});

	it("gives an empty list and no percent for a step with no tasks", async () => {
		const { db, llm, profile } = await setup();
		const tools = createAgentTools({
			db,
			dataset: { ...dataset, tasks: [] },
			llm,
		});
		const getStepTasks = tools.find((t) => t.name === "getStepTasks");

		const result = await getStepTasks?.run(
			{ skillId: 13 },
			{ profileId: profile.id, confirmedSkips: new Set() },
		);

		expect(result).toMatchObject({
			ok: true,
			summary: { done: 0, total: 0, percent: null, currentLevel: 0 },
			tasks: [],
		});
	});
});

describe("setTaskDone (D42)", () => {
	it("checks a task, saves it, and starts a to-do step, as the task list does", async () => {
		const { db, profile, run, saved } = await setup();

		const result = await run("setTaskDone", {
			taskId: "docker-write-dockerfile",
			done: true,
		});

		expect(result).toEqual({
			ok: true,
			changed: true,
			task: {
				id: "docker-write-dockerfile",
				skillId: 13,
				description:
					"Write a Dockerfile for a small Node.js app and run it locally.",
				done: true,
			},
			step: {
				position: 4,
				skillId: 13,
				skillName: "Docker",
				statusBefore: "todo",
				status: "in-progress",
			},
			summary: { done: 1, total: 4, percent: 25, currentLevel: 1 },
		});
		expect(saved()?.steps[3]?.status).toBe("in-progress");
		expect(getDoneTaskIds(db, profile.id)).toEqual(
			new Set(["docker-write-dockerfile"]),
		);
	});

	it("marks the step done with its last task, and opens it again when one is unchecked", async () => {
		const { db, profile, run, saved } = await setup();

		await run("setTaskDone", {
			taskId: "devops-map-release-steps",
			done: true,
		});
		const last = await run("setTaskDone", {
			taskId: "devops-automate-tests-on-push",
			done: true,
		});
		const undone = await run("setTaskDone", {
			taskId: "devops-map-release-steps",
			done: false,
		});

		expect(last).toMatchObject({
			step: { statusBefore: "in-progress", status: "done" },
			summary: { done: 2, total: 2, percent: 100, currentLevel: 2 },
		});
		expect(undone).toMatchObject({
			changed: true,
			task: { done: false },
			step: { statusBefore: "done", status: "in-progress" },
		});
		expect(saved()?.steps[1]?.status).toBe("in-progress");
		expect(getDoneTaskIds(db, profile.id)).toEqual(
			new Set(["devops-automate-tests-on-push"]),
		);
	});

	it("says nothing changed when the task already is as asked", async () => {
		const { run, saved } = await setup();
		await run("setTaskDone", { taskId: "docker-write-dockerfile", done: true });
		const before = saved();

		const again = await run("setTaskDone", {
			taskId: "docker-write-dockerfile",
			done: true,
		});
		const notDone = await run("setTaskDone", {
			taskId: "docker-run-official-image",
			done: false,
		});

		expect(again).toMatchObject({
			ok: true,
			changed: false,
			step: { statusBefore: "in-progress", status: "in-progress" },
		});
		expect(notDone).toMatchObject({ ok: true, changed: false });
		expect(saved()).toEqual(before);
	});

	it("refuses a locked task, an unknown id, a task of a skill not in the path, and bad input, saving nothing", async () => {
		const { db, profile, run, saved } = await setup();
		const before = saved();

		expect(
			await run("setTaskDone", {
				taskId: "docker-persist-with-volume",
				done: true,
			}),
		).toEqual({
			ok: false,
			reason:
				"This task needs Docker level 2, and you are at level 1. Finish the tasks before it first.",
		});
		expect(
			await run("setTaskDone", { taskId: "docker-fly-to-mars", done: true }),
		).toEqual({
			ok: false,
			reason:
				"there is no task docker-fly-to-mars: use a task id from getStepTasks",
		});
		expect(
			await run("setTaskDone", { taskId: "bash-first-script", done: true }),
		).toMatchObject({
			ok: false,
			reason: expect.stringContaining("not part of any step"),
		});
		for (const input of [
			{ taskId: "docker-write-dockerfile" },
			{ taskId: "docker-write-dockerfile", done: "yes" },
			{ taskId: "", done: true },
			{ taskId: "x".repeat(201), done: true },
			{ taskId: "docker-write-dockerfile", done: true, profileId: "x" },
		]) {
			const result = await run("setTaskDone", input);
			expect(!result.ok && result.reason).toMatch(
				/^bad input for setTaskDone: /,
			);
		}
		expect(saved()).toEqual(before);
		expect(getDoneTaskIds(db, profile.id).size).toBe(0);
	});

	it("gives the same refusal and saves the same as the task list's route", async () => {
		const route = await setup();
		const tool = await setup();
		const app = buildApp({ db: route.db, dataset, llm: route.llm });
		const put = (taskId: string, done: boolean) =>
			app.inject({
				method: "PUT",
				url: `/profiles/${route.profile.id}/tasks/${taskId}`,
				body: { done },
			});

		const locked = await put("docker-persist-with-volume", true);
		await put("docker-write-dockerfile", true);
		await put("docker-run-official-image", true);
		await app.close();
		const refused = await tool.run("setTaskDone", {
			taskId: "docker-persist-with-volume",
			done: true,
		});
		await tool.run("setTaskDone", {
			taskId: "docker-write-dockerfile",
			done: true,
		});
		await tool.run("setTaskDone", {
			taskId: "docker-run-official-image",
			done: true,
		});

		expect(locked.statusCode).toBe(409);
		expect(refused).toEqual({ ok: false, reason: locked.json().message });
		const statuses = (path: ReturnType<typeof tool.saved>) =>
			path?.steps.map((step) => step.status);
		expect(statuses(tool.saved())).toEqual(statuses(route.saved()));
		expect(getDoneTaskIds(tool.db, tool.profile.id)).toEqual(
			getDoneTaskIds(route.db, route.profile.id),
		);
	});
});

describe("addSkillToGoal", () => {
	it("adds the skill, plans the path again as a new version, and gives what changed", async () => {
		const { run, db, profile, saved } = await setup();

		const result = await run("addSkillToGoal", { skillId: 97 });

		expect(result).toMatchObject({
			ok: true,
			diff: {
				added: [{ skillId: 97, skillName: "Bash" }],
				removed: [],
				keptDone: [],
			},
		});
		expect(pathOf(result).version).toBe(2);
		expect(names(pathOf(result))).toContain("Bash");
		expect(saved()?.version).toBe(2);
		expect(getProfile(db, profile.id)?.gapChoices).toEqual([
			{ choice: "add", skillId: 97, targetLevel: 3 },
		]);
	});

	it("builds the order again and brings skipped steps back as todo, as any replan (D26)", async () => {
		const { run, saved } = await setup();
		await run("moveStep", { skillId: 233, toPosition: 5 });
		await run("skipStep", { skillId: 177 });

		await run("addSkillToGoal", { skillId: 97 });

		expect(order(saved())?.slice(0, 2)).toEqual(["Git", "DevOps"]);
		expect(saved()?.steps[1]?.status).toBe("todo");
	});

	it("refuses a skill that is not in the graph, or one the user already has at that level", async () => {
		const { run, db, profile, saved } = await setup({
			skills: [{ skillId: 97, level: 4 }],
		});

		expect(await run("addSkillToGoal", { skillId: 999 })).toEqual({
			ok: false,
			reason: "skill 999 does not exist",
		});
		expect(
			await run("addSkillToGoal", { skillId: 97, targetLevel: 3 }),
		).toEqual({
			ok: false,
			reason: "you already have Bash at level 4, which meets target level 3",
		});
		expect(getProfile(db, profile.id)?.gapChoices).toEqual([]);
		expect(saved()?.version).toBe(1);
	});
});

describe("the goal tools plan without the AI (D43)", () => {
	/** A first path whose AI tips skip DevOps and shorten Docker. */
	const tips = {
		answer: {
			steps: [
				{
					skillId: 177,
					action: "skip",
					basedOn: "Python",
					reason: "Python scripting covers the DevOps basics",
				},
				{
					skillId: 13,
					action: "shorten",
					hours: 10,
					basedOn: "Python",
					reason: "Python taught you to script your setups",
				},
			],
		},
	};

	it.each([
		["addSkillToGoal", { skillId: 97 }],
		["removeSkillFromGoal", { skillId: 88 }],
	])(
		"%s asks the AI nothing, so the new path has no tips and Docker gets its full hours",
		async (name, input) => {
			const llm = createFakeClient(tips);
			const { run, saved } = await setup(
				{ skills: [{ skillId: 75, level: 4 }] },
				true,
				llm,
			);
			const docker = (path = saved()) =>
				path?.steps.find((s) => s.skillId === 13);
			const planned = docker()?.tip?.action === "shorten" && docker()?.tip;
			if (!planned || !("plannedHours" in planned)) {
				throw new Error("the first path should have a shortened Docker");
			}
			expect(llm.requests).toHaveLength(1);

			const result = await run(name, input);

			expect(result.ok).toBe(true);
			expect(llm.requests).toHaveLength(1);
			expect(saved()?.version).toBe(2);
			expect(saved()?.meta).toBeUndefined();
			expect(saved()?.steps.map((s) => s.tip)).toEqual(
				saved()?.steps.map(() => null),
			);
			expect(docker()?.hours).toBe(planned.plannedHours);
		},
	);

	it("brings a step the AI skipped back as todo", async () => {
		const llm = createFakeClient(tips);
		const { run, saved } = await setup(
			{ skills: [{ skillId: 75, level: 4 }] },
			true,
			llm,
		);
		const devOps = () => saved()?.steps.find((s) => s.skillId === 177);
		expect(devOps()?.status).toBe("skipped");

		await run("addSkillToGoal", { skillId: 97 });

		expect(devOps()?.status).toBe("todo");
	});
});

describe("removeSkillFromGoal", () => {
	it("removes the skill and the prerequisites only it needed, keeping the work done", async () => {
		const { run, db, saved } = await setup();
		const first = saved();
		if (first === undefined) throw new Error("no path");
		saveStepStatuses(db, {
			id: first.id,
			steps: first.steps.map((s) =>
				s.skillId === 233 ? { ...s, status: "done" } : s,
			),
		});

		const result = await run("removeSkillFromGoal", { skillId: 88 });

		expect(result).toMatchObject({
			ok: true,
			diff: {
				removed: [
					{ skillName: "DevOps", status: "todo" },
					{ skillName: "Kubernetes", status: "todo" },
				],
				keptDone: [{ skillId: 233, skillName: "Git" }],
			},
		});
		expect(order(saved())).toEqual(["Git", "Linux", "Docker"]);
		expect(saved()?.steps[0]?.status).toBe("done");
	});

	it("refuses a skill that is not in the graph", async () => {
		const { run } = await setup();

		expect(await run("removeSkillFromGoal", { skillId: 999 })).toEqual({
			ok: false,
			reason: "skill 999 does not exist",
		});
	});
});

describe("a session", () => {
	it("acts only on its own profile", async () => {
		const { db, llm, run, saved } = await setup();
		const other = createProfile(db, {
			name: "Kim",
			yearsOfExperience: 1,
			weeklyHours: 10,
			skills: [],
			goal: { kind: "stack", skillIds: [88, 13, 204, 233] },
		});
		await createPlanner({ db, dataset, llm })(other, "start-over");
		const otherBefore = getLatestPath(db, other.id);

		await run("moveStep", { skillId: 233, toPosition: 5 });
		await run("setTaskDone", { taskId: "git-first-repo", done: true });
		await run("addSkillToGoal", { skillId: 97 });

		expect(saved()?.version).toBe(2);
		expect(getLatestPath(db, other.id)).toEqual(otherBefore);
		expect(getProfile(db, other.id)?.gapChoices).toEqual([]);
		expect(getDoneTaskIds(db, other.id).size).toBe(0);
	});
});
