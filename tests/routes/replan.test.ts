import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import type { LlmClient } from "../../src/llm/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const missingId = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";
const apps: ReturnType<typeof buildApp>[] = [];

afterEach(async () => {
	await Promise.all(apps.splice(0).map((app) => app.close()));
});

type Step = {
	position: number;
	skillName: string;
	fromLevel: number;
	toLevel: number;
	hours: number;
	status: string;
};
type Item = { skillId: number; skillName: string };
type Replanned = {
	id: string;
	version: number;
	steps: Step[];
	diff: {
		added: Item[];
		removed: (Item & { status: string })[];
		kept: Item[];
		keptDone: Item[];
	};
};

function start(
	llm: LlmClient = createFakeClient({ error: { kind: "disabled" } }),
) {
	const app = buildApp({ db: openDatabase(":memory:"), dataset, llm });
	apps.push(app);
	return app;
}

async function createProfile(
	app: ReturnType<typeof buildApp>,
	patch: object = {},
): Promise<string> {
	const res = await app.inject({
		method: "POST",
		url: "/profiles",
		body: {
			name: "Sam",
			yearsOfExperience: 2,
			weeklyHours: 10,
			skills: [],
			goal: { kind: "role", roleId: "backend-ts" },
			...patch,
		},
	});
	return res.json<{ id: string }>().id;
}

const replan = (app: ReturnType<typeof buildApp>, id: string) =>
	app.inject({ method: "POST", url: `/profiles/${id}/path/replan` });

const names = (items: Item[]) => items.map((i) => i.skillName);

/** Marks the steps with these skill names, by their position in the path. */
async function mark(
	app: ReturnType<typeof buildApp>,
	path: { id: string; steps: Step[] },
	action: "done" | "skip",
	...skillNames: string[]
) {
	for (const name of skillNames) {
		const step = path.steps.find((s) => s.skillName === name);
		if (step === undefined) throw new Error(`no step ${name}`);
		const res = await app.inject({
			method: "POST",
			url: `/paths/${path.id}/steps/${step.position}/${action}`,
		});
		expect(res.statusCode).toBe(200);
	}
}

describe("POST /profiles/:id/path/replan (D26)", () => {
	it("after the goal changes from Backend TS to DevOps, keeps done steps that still matter and shows what changed", async () => {
		const app = start();
		const id = await createProfile(app);
		const first = (
			await app.inject({ method: "POST", url: `/profiles/${id}/path` })
		).json<Replanned>();
		await mark(app, first, "done", "Git", "Docker", "Node.js");
		await mark(app, first, "skip", "JavaScript");
		await app.inject({
			method: "PUT",
			url: `/profiles/${id}/goal`,
			body: { kind: "role", roleId: "devops" },
		});

		const res = await replan(app, id);

		expect(res.statusCode).toBe(201);
		const second = res.json<Replanned>();
		expect(second.version).toBe(2);
		expect(second.id).not.toBe(first.id);
		const byName = (name: string) =>
			second.steps.find((s) => s.skillName === name);
		// Git 0 -> 3 in both paths: done, and it stays done.
		expect(byName("Git")).toMatchObject({ status: "done", hours: 12 });
		// Docker was done to level 2; DevOps wants 4, so 2 levels are left.
		expect(byName("Docker")).toMatchObject({
			fromLevel: 2,
			toLevel: 4,
			hours: 16,
			status: "todo",
		});
		expect(names(second.diff.keptDone)).toEqual(["Git"]);
		expect(names(second.diff.kept)).toEqual(["Docker"]);
		expect(names(second.diff.added)).toEqual([
			"Linux",
			"DevOps",
			"Bash",
			"GitHub Actions",
			"AWS",
			"Terraform",
			"Kubernetes",
			"Grafana",
		]);
		expect(second.diff.removed.map((r) => [r.skillName, r.status])).toEqual([
			["JavaScript", "skipped"],
			["Node.js", "done"],
			["TypeScript", "todo"],
			["API", "todo"],
			["SQL", "todo"],
			["Jest", "todo"],
			["Nest.js", "todo"],
			["PostgreSQL", "todo"],
			["REST API", "todo"],
			["Redis", "todo"],
		]);
	});

	it("saves the new version, which GET returns, and keeps the old one", async () => {
		const app = start();
		const id = await createProfile(app);
		const first = (
			await app.inject({ method: "POST", url: `/profiles/${id}/path` })
		).json<Replanned>();
		await mark(app, first, "done", "Git");

		const second = (await replan(app, id)).json<Replanned>();

		const latest = await app.inject({
			method: "GET",
			url: `/profiles/${id}/path`,
		});
		const { diff, ...saved } = second;
		expect(latest.json()).toEqual(saved);
		expect(diff.keptDone).toEqual([{ skillId: 233, skillName: "Git" }]);
		const old = await app.inject({
			method: "GET",
			url: `/paths/${first.id}/next`,
		});
		expect(old.statusCode).toBe(200);
	});

	it("counts the kept work in the new path's progress", async () => {
		const app = start();
		const id = await createProfile(app);
		const first = (
			await app.inject({ method: "POST", url: `/profiles/${id}/path` })
		).json<Replanned>();
		await mark(app, first, "done", "Git", "Docker");
		await app.inject({
			method: "PUT",
			url: `/profiles/${id}/goal`,
			body: { kind: "role", roleId: "devops" },
		});
		const second = (await replan(app, id)).json<Replanned>();

		const next = await app.inject({
			method: "GET",
			url: `/paths/${second.id}/next`,
		});

		// 267 hours as built, less Docker's 16 done hours: 251. Git's 12 are done.
		expect(next.json().summary).toEqual({
			percentDone: 4,
			hoursLeft: 239,
			weeksLeft: 24,
			hoursSkipped: 0,
			percentSkipped: 0,
		});
		expect(next.json().next.skillName).toBe("Linux");
	});

	it("builds version 1, with every step added, when the profile has no path yet", async () => {
		const app = start();
		const id = await createProfile(app);

		const res = await replan(app, id);

		expect(res.statusCode).toBe(201);
		const body = res.json<Replanned>();
		expect(body.version).toBe(1);
		expect(names(body.diff.added)).toEqual(body.steps.map((s) => s.skillName));
		expect(body.diff).toMatchObject({ removed: [], kept: [], keptDone: [] });
	});

	it("asks the AI for tips only on the steps still to do", async () => {
		const llm = createFakeClient({ answer: { steps: [] } });
		const app = start(llm);
		// With a listed skill, the AI is asked for tips (D21).
		const id = await createProfile(app, {
			skills: [{ skillId: 75, level: 4 }],
		});
		const first = (
			await app.inject({ method: "POST", url: `/profiles/${id}/path` })
		).json<Replanned>();
		await mark(app, first, "done", "Git");

		const second = (await replan(app, id)).json();

		const prompt = llm.requests[1]?.prompt ?? "";
		expect(llm.requests).toHaveLength(2);
		expect(prompt).toContain("Docker");
		expect(prompt).not.toContain("233: Git");
		expect(second.meta).toEqual({ source: "ai" });
	});

	it("returns 404 for a profile that does not exist", async () => {
		const res = await replan(start(), missingId);

		expect(res.statusCode).toBe(404);
	});
});

describe("POST /profiles/:id/path after progress", () => {
	it("starts over: a new version with every step todo", async () => {
		const app = start();
		const id = await createProfile(app);
		const first = (
			await app.inject({ method: "POST", url: `/profiles/${id}/path` })
		).json<Replanned>();
		await mark(app, first, "done", "Git");

		const again = (
			await app.inject({ method: "POST", url: `/profiles/${id}/path` })
		).json<Replanned>();

		expect(again.version).toBe(2);
		expect(again.steps.every((s) => s.status === "todo")).toBe(true);
	});
});
