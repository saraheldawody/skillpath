import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import type { Dataset } from "../../src/domain/data.js";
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

function start(data: Dataset = dataset) {
	const app = buildApp({
		db: openDatabase(":memory:"),
		dataset: data,
		llm: createFakeClient({ error: { kind: "disabled" } }),
	});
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

describe("GET /profiles/:id/path", () => {
	it("reads back the saved path", async () => {
		const app = start();
		const id = await create(app);
		const built = (await build(app, id)).json();

		const res = await read(app, id);

		expect(res.statusCode).toBe(200);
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
