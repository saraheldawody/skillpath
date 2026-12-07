import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const missingId = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";
const apps: ReturnType<typeof buildApp>[] = [];

afterEach(async () => {
	await Promise.all(apps.splice(0).map((app) => app.close()));
});

type Step = { position: number; skillName: string; status: string };
type Summary = { percentDone: number; hoursLeft: number; weeksLeft: number };
type Progress = { next: Step | null; summary: Summary };

/**
 * An app with a saved path: DevOps 16 h, Docker 24 h, Kubernetes 45 h, at
 * 10 hours a week. Kubernetes needs DevOps (its parent) and Docker.
 */
async function startWithPath() {
	const app = buildApp({
		db: openDatabase(":memory:"),
		dataset,
		llm: createFakeClient({ error: { kind: "disabled" } }),
	});
	apps.push(app);
	const profile = await app.inject({
		method: "POST",
		url: "/profiles",
		body: {
			name: "Sam",
			yearsOfExperience: 1,
			weeklyHours: 10,
			skills: [],
			goal: { kind: "stack", skillIds: [88, 13] },
		},
	});
	const profileId = profile.json<{ id: string }>().id;
	const built = await app.inject({
		method: "POST",
		url: `/profiles/${profileId}/path`,
	});
	const pathId = built.json<{ id: string }>().id;

	const mark = (
		action: "done" | "skip",
		stepId: number | string,
		id = pathId,
	) =>
		app.inject({
			method: "POST",
			url: `/paths/${id}/steps/${stepId}/${action}`,
		});
	const next = (id = pathId) =>
		app.inject({ method: "GET", url: `/paths/${id}/next` });
	return { app, profileId, pathId, mark, next };
}

const nextName = (body: Progress) => body.next?.skillName ?? null;

describe("POST /paths/:id/steps/:stepId/done and /skip (D25)", () => {
	it("marks the step, saves it, and answers with the path, the next step and the summary", async () => {
		const { app, profileId, mark } = await startWithPath();

		const res = await mark("done", 1);

		expect(res.statusCode).toBe(200);
		const body = res.json();
		expect(body.steps.map((s: Step) => [s.skillName, s.status])).toEqual([
			["DevOps", "done"],
			["Docker", "todo"],
			["Kubernetes", "todo"],
		]);
		expect(body.next).toMatchObject({
			position: 2,
			skillName: "Docker",
			status: "todo",
		});
		expect(body.summary).toEqual({
			percentDone: 18,
			hoursLeft: 69,
			weeksLeft: 7,
		});
		const saved = await app.inject({
			method: "GET",
			url: `/profiles/${profileId}/path`,
		});
		expect(saved.json().steps[0].status).toBe("done");
	});

	it("skips a step, which leaves the hours left and the percent", async () => {
		const { mark } = await startWithPath();
		await mark("done", 1);

		const res = await mark("skip", 2);

		expect(res.json().steps[1].status).toBe("skipped");
		expect(res.json().summary).toEqual({
			percentDone: 26,
			hoursLeft: 45,
			weeksLeft: 5,
		});
	});

	it("allows a repeat, and a switch between done and skipped", async () => {
		const { mark } = await startWithPath();

		await mark("done", 1);
		const again = await mark("done", 1);
		const switched = await mark("skip", 1);

		expect(again.statusCode).toBe(200);
		expect(again.json().steps[0].status).toBe("done");
		expect(switched.statusCode).toBe(200);
		expect(switched.json().steps[0].status).toBe("skipped");
	});

	it("returns 404 for a path or a step that does not exist", async () => {
		const { mark, pathId } = await startWithPath();

		const noPath = await mark("done", 1, missingId);
		const noStep = await mark("skip", 4);

		expect(noPath.statusCode).toBe(404);
		expect(noPath.json().message).toBe(`path ${missingId} does not exist`);
		expect(noStep.statusCode).toBe(404);
		expect(noStep.json().message).toBe(`path ${pathId} has no step 4`);
	});

	it.each(["0", "abc", "1.5"])("returns 400 for step %s", async (stepId) => {
		const { mark } = await startWithPath();

		expect((await mark("done", stepId)).statusCode).toBe(400);
	});

	it("returns 400 for a path id that is not a UUID, and accepts one in upper case", async () => {
		const { mark, pathId } = await startWithPath();

		expect((await mark("done", 1, "abc")).statusCode).toBe(400);
		expect((await mark("done", 1, pathId.toUpperCase())).statusCode).toBe(200);
	});
});

describe("GET /paths/:id/next", () => {
	it("moves forward as steps are done or skipped, and gives null at the end", async () => {
		const { mark, next } = await startWithPath();

		expect(nextName((await next()).json())).toBe("DevOps");
		await mark("done", 1);
		expect(nextName((await next()).json())).toBe("Docker");
		await mark("skip", 2);
		expect(nextName((await next()).json())).toBe("Kubernetes");
		await mark("done", 3);

		const end = await next();
		expect(end.statusCode).toBe(200);
		expect(end.json()).toEqual({
			next: null,
			summary: { percentDone: 100, hoursLeft: 0, weeksLeft: 0 },
		});
	});

	it("never gives a step before its prerequisites, even when it was done first", async () => {
		const { mark, next } = await startWithPath();

		await mark("done", 3);
		expect(nextName((await next()).json())).toBe("DevOps");
		await mark("done", 1);
		expect(nextName((await next()).json())).toBe("Docker");
	});

	it("gives the next step with its name, and the summary", async () => {
		const { next } = await startWithPath();

		expect((await next()).json()).toEqual({
			next: {
				position: 1,
				skillId: 177,
				skillName: "DevOps",
				fromLevel: 0,
				toLevel: 2,
				hours: 16,
				reason: "prerequisite",
				status: "todo",
				tip: null,
			},
			summary: { percentDone: 0, hoursLeft: 85, weeksLeft: 9 },
		});
	});

	it("returns 404 for a path that does not exist, and 400 for an id that is not a UUID", async () => {
		const { next } = await startWithPath();

		const missing = await next(missingId);
		expect(missing.statusCode).toBe(404);
		expect(missing.json().message).toBe(`path ${missingId} does not exist`);
		expect((await next("abc")).statusCode).toBe(400);
	});
});
