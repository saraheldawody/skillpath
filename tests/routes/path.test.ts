import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import type { Dataset } from "../../src/domain/data.js";
import type { LlmClient } from "../../src/llm/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const missingId = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";

// Real ids: Docker 13, Kubernetes 88 (under DevOps), JavaScript 7, React.js 9.
const newProfile = {
	name: "Sam",
	yearsOfExperience: 1,
	weeklyHours: 10,
	skills: [],
	goal: { kind: "stack", skillIds: [88, 13] },
};

type Step = {
	position: number;
	skillName: string;
	fromLevel: number;
	toLevel: number;
	hours: number;
	reason: string;
	status: string;
	tip: unknown;
};
type PathBody = {
	id: string;
	totalHours: number;
	weeks: number;
	weeklyHours: number;
	goal: unknown;
	steps: Step[];
};

const apps: ReturnType<typeof buildApp>[] = [];

function start(
	data: Dataset = dataset,
	llm: LlmClient = createFakeClient({ error: { kind: "disabled" } }),
) {
	const app = buildApp({ db: openDatabase(":memory:"), dataset: data, llm });
	apps.push(app);
	return app;
}

afterEach(async () => {
	await Promise.all(apps.splice(0).map((app) => app.close()));
});

async function create(
	app: ReturnType<typeof buildApp>,
	patch: object = {},
): Promise<string> {
	const res = await app.inject({
		method: "POST",
		url: "/profiles",
		body: { ...newProfile, ...patch },
	});
	expect(res.statusCode).toBe(201);
	return res.json<{ id: string }>().id;
}

const build = (app: ReturnType<typeof buildApp>, id: string) =>
	app.inject({ method: "POST", url: `/profiles/${id}/path` });
const read = (app: ReturnType<typeof buildApp>, id: string) =>
	app.inject({ method: "GET", url: `/profiles/${id}/path` });

const names = (body: PathBody) => body.steps.map((s) => s.skillName);

describe("POST /profiles/:id/path", () => {
	it("builds and saves the path, with Docker before Kubernetes", async () => {
		const app = start();
		const id = await create(app);

		const res = await build(app, id);

		expect(res.statusCode).toBe(201);
		expect(res.headers.location).toBe(`/profiles/${id}/path`);
		const body = res.json<PathBody>();
		expect(names(body)).toEqual(["DevOps", "Docker", "Kubernetes"]);
		expect(body.steps[0]).toEqual({
			position: 1,
			skillId: 177,
			skillName: "DevOps",
			fromLevel: 0,
			toLevel: 2,
			hours: 16,
			reason: "prerequisite",
			status: "todo",
			tip: null,
			// DevOps has two tasks for level 1 -> 2, and no task unlocks level 1 (D37).
			tasks: { done: 0, total: 2, percent: 0, currentLevel: 1 },
		});
		// DevOps 16 + Docker 24 + Kubernetes 45 = 85 hours, at 10 a week.
		expect(body).toMatchObject({ totalHours: 85, weeks: 9, weeklyHours: 10 });
	});

	it("puts JavaScript before React.js", async () => {
		const app = start();
		const id = await create(app, { goal: { kind: "stack", skillIds: [9, 7] } });

		const body = (await build(app, id)).json<PathBody>();

		expect(names(body).indexOf("JavaScript")).toBeLessThan(
			names(body).indexOf("React.js"),
		);
	});

	it("starts each step at the user's current level", async () => {
		const app = start();
		const id = await create(app, { skills: [{ skillId: 13, level: 2 }] });

		const body = (await build(app, id)).json<PathBody>();

		expect(body.steps.find((s) => s.skillName === "Docker")).toMatchObject({
			fromLevel: 2,
			toLevel: 3,
			hours: 8,
		});
	});

	it("leaves out skills the user removed from the gap", async () => {
		const app = start();
		const id = await create(app);
		await app.inject({
			method: "DELETE",
			url: `/profiles/${id}/gap/skills/13`,
		});

		const body = (await build(app, id)).json<PathBody>();

		expect(names(body)).toEqual(["DevOps", "Kubernetes"]);
	});

	it("saves an empty path for a user who already meets the goal", async () => {
		const app = start();
		const id = await create(app, {
			skills: [
				{ skillId: 88, level: 4 },
				{ skillId: 13, level: 3 },
			],
		});

		const res = await build(app, id);

		expect(res.statusCode).toBe(201);
		expect(res.json()).toMatchObject({ steps: [], totalHours: 0, weeks: 0 });
	});

	it("answers 500 and saves nothing when the data has a cycle", async () => {
		const app = start({
			...dataset,
			prereqs: [
				...dataset.prereqs,
				{
					before: 88,
					beforeName: "Kubernetes",
					after: 13,
					afterName: "Docker",
				},
			],
		});
		const id = await create(app);

		const res = await build(app, id);

		expect(res.statusCode).toBe(500);
		expect(res.json()).toEqual({
			statusCode: 500,
			error: "Internal Server Error",
			message:
				"the data files have a cycle, so these skills cannot be put in order: Kubernetes, Docker",
		});
		expect((await read(app, id)).statusCode).toBe(404);
	});

	it("returns 404 for a profile that does not exist", async () => {
		const res = await build(start(), missingId);

		expect(res.statusCode).toBe(404);
		expect(res.json()).toMatchObject({
			message: `profile ${missingId} does not exist`,
		});
	});

	it("returns 400 for an id that is not a UUID", async () => {
		expect((await build(start(), "abc")).statusCode).toBe(400);
	});
});

describe("POST /profiles/:id/path with AI tips (D21)", () => {
	// Python 75 and the custom skill Ansible change nothing in the gap, so the
	// path is DevOps 16, Docker 24 and Kubernetes 45 hours, as above.
	const withSkills = {
		skills: [
			{ skillId: 75, level: 4 },
			{ customName: "Ansible", level: 2 },
		],
	};
	const stepsOf = (body: PathBody) =>
		body.steps.map(({ skillName, hours, status, tip }) => ({
			skillName,
			hours,
			status,
			tip,
		}));

	it("applies the tips that pass the checks, and saves them", async () => {
		const llm = createFakeClient({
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
						basedOn: "Ansible",
						reason: "Ansible taught you how servers are set up",
					},
					{
						skillId: 88,
						action: "skip",
						basedOn: "Python",
						reason: "Python is enough",
					},
					{
						skillId: 9999,
						action: "skip",
						basedOn: "Python",
						reason: "Python",
					},
				],
			},
		});
		const app = start(dataset, llm);
		const id = await create(app, withSkills);

		const res = await build(app, id);

		expect(res.statusCode).toBe(201);
		const body = res.json();
		expect(body.meta).toEqual({ source: "ai" });
		expect(stepsOf(body)).toEqual([
			{
				skillName: "DevOps",
				hours: 16,
				status: "skipped",
				tip: {
					action: "skip",
					reason: "Python scripting covers the DevOps basics",
				},
			},
			{
				skillName: "Docker",
				hours: 12,
				status: "todo",
				tip: {
					action: "shorten",
					reason: "Ansible taught you how servers are set up",
					plannedHours: 24,
				},
			},
			// A goal step is never skipped.
			{ skillName: "Kubernetes", hours: 45, status: "todo", tip: null },
		]);
		// Docker 12 + Kubernetes 45 = 57 hours; the skipped DevOps step does not count.
		expect(body).toMatchObject({ totalHours: 57, weeks: 6 });
		const saved = (await read(app, id)).json();
		expect(stepsOf(saved)).toEqual(stepsOf(body));
		expect(saved.meta).toEqual({ source: "ai" });
	});

	it("sends the AI the user's skills and the steps, not the profile's name", async () => {
		const llm = createFakeClient({ answer: { steps: [] } });
		const app = start(dataset, llm);
		const id = await create(app, withSkills);

		await build(app, id);

		expect(llm.requests).toHaveLength(1);
		const [request] = llm.requests;
		expect(request?.feature).toBe("path-tips");
		expect(request?.prompt).toContain("Python: 4\nAnsible: 2");
		expect(request?.prompt).toContain(
			"177: DevOps, level 0 to 2, 16 hours, prerequisite",
		);
		expect(request?.prompt).not.toContain(newProfile.name);
	});

	it("keeps the path as built when the AI fails, and says so in meta, also when read later", async () => {
		const app = start(
			dataset,
			createFakeClient({ error: { kind: "provider-down" } }),
		);
		const id = await create(app, withSkills);

		const res = await build(app, id);

		expect(res.statusCode).toBe(201);
		const body = res.json();
		const fallback = {
			source: "fallback",
			note: "AI tips not available right now",
		};
		expect(body.meta).toEqual(fallback);
		expect((await read(app, id)).json().meta).toEqual(fallback);
		expect(stepsOf(body)).toEqual([
			{ skillName: "DevOps", hours: 16, status: "todo", tip: null },
			{ skillName: "Docker", hours: 24, status: "todo", tip: null },
			{ skillName: "Kubernetes", hours: 45, status: "todo", tip: null },
		]);
		expect(body).toMatchObject({ totalHours: 85, weeks: 9 });
	});

	it("does not ask the AI for a user with no skills, and gives no meta", async () => {
		const llm = createFakeClient({ answer: { steps: [] } });
		const app = start(dataset, llm);
		const id = await create(app);

		const res = await build(app, id);

		expect(res.json()).not.toHaveProperty("meta");
		expect((await read(app, id)).json()).not.toHaveProperty("meta");
		expect(llm.requests).toEqual([]);
	});
});

describe("GET /profiles/:id/path", () => {
	it("reads back the saved path, with its meta (D24)", async () => {
		const app = start();
		// With a skill, the AI is asked; the test's AI is off, so meta is a fallback.
		const id = await create(app, { skills: [{ skillId: 75, level: 4 }] });
		const built = (await build(app, id)).json();

		const res = await read(app, id);

		expect(res.statusCode).toBe(200);
		expect(built.meta).toMatchObject({ source: "fallback" });
		expect(res.json()).toEqual(built);
	});

	it("returns the newest path after a rebuild", async () => {
		const app = start();
		const id = await create(app);
		await build(app, id);
		await app.inject({
			method: "PUT",
			url: `/profiles/${id}/skills`,
			body: [{ skillId: 13, level: 3 }],
		});
		const rebuilt = (await build(app, id)).json<PathBody>();

		const body = (await read(app, id)).json<PathBody>();

		expect(body.id).toBe(rebuilt.id);
		expect(names(body)).toEqual(["DevOps", "Kubernetes"]);
	});

	it("keeps the goal and weeks it was built with until the next rebuild", async () => {
		const app = start();
		const id = await create(app);
		await build(app, id);
		await app.inject({
			method: "PUT",
			url: `/profiles/${id}/goal`,
			body: { kind: "role", roleId: "devops" },
		});

		const body = (await read(app, id)).json<PathBody>();

		expect(body.goal).toEqual(newProfile.goal);
		expect(names(body)).toEqual(["DevOps", "Docker", "Kubernetes"]);
	});

	it("accepts the profile id in upper case", async () => {
		const app = start();
		const id = await create(app);
		await build(app, id);

		expect((await read(app, id.toUpperCase())).statusCode).toBe(200);
	});

	it("returns 404 with a hint when the profile has no path yet", async () => {
		const app = start();
		const id = await create(app);

		const res = await read(app, id);

		expect(res.statusCode).toBe(404);
		expect(res.json()).toEqual({
			statusCode: 404,
			error: "Not Found",
			message: `profile ${id} has no path yet; POST /profiles/${id}/path builds one`,
		});
	});

	it("returns 404 for a profile that does not exist", async () => {
		const res = await read(start(), missingId);

		expect(res.statusCode).toBe(404);
		expect(res.json()).toMatchObject({
			message: `profile ${missingId} does not exist`,
		});
	});

	it("returns 400 for an id that is not a UUID", async () => {
		expect((await read(start(), "abc")).statusCode).toBe(400);
	});
});
