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
import type { NewProfile } from "../../src/domain/profile.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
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
async function setup(patch: Partial<NewProfile> = {}, build = true) {
	const db = openDatabase(":memory:");
	const llm = createFakeClient({ error: { kind: "disabled" } });
	const profile = createProfile(db, {
		name: "Sam",
		yearsOfExperience: 2,
		weeklyHours: 10,
		skills: [],
		goal: { kind: "stack", skillIds: [88, 13, 204, 233] },
		...patch,
	});
	if (build) await createPlanner({ db, dataset, llm })(profile, undefined);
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
	it("gives the seven tools of the brief, each with a description and an input schema", async () => {
		const { tools } = await setup();

		expect(tools.map((t) => t.name)).toEqual([
			"getProfile",
			"getPath",
			"explainStep",
			"moveStep",
			"skipStep",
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
		});
	});

	it("says when the user has no path yet, as do the step tools", async () => {
		const { run } = await setup({}, false);

		for (const [name, input] of [
			["getPath", {}],
			["explainStep", { skillId: 13 }],
			["moveStep", { skillId: 13, toPosition: 1 }],
			["skipStep", { skillId: 13 }],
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
		await createPlanner({ db, dataset, llm })(other, undefined);
		const otherBefore = getLatestPath(db, other.id);

		await run("moveStep", { skillId: 233, toPosition: 5 });
		await run("addSkillToGoal", { skillId: 97 });

		expect(saved()?.version).toBe(2);
		expect(getLatestPath(db, other.id)).toEqual(otherBefore);
		expect(getProfile(db, other.id)?.gapChoices).toEqual([]);
	});
});
