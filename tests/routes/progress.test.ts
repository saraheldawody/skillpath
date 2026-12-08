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
type Summary = {
	percentDone: number;
	hoursLeft: number;
	weeksLeft: number;
	hoursSkipped: number;
	percentSkipped: number;
};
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
	const skip = (stepId: number, body: object) =>
		app.inject({
			method: "POST",
			url: `/paths/${pathId}/steps/${stepId}/skip`,
			body,
		});
	const move = (stepId: number, body: object, id = pathId) =>
		app.inject({
			method: "POST",
			url: `/paths/${id}/steps/${stepId}/move`,
			body,
		});
	const setStatus = (stepId: number | string, body: unknown, id = pathId) =>
		app.inject({
			method: "PUT",
			url: `/paths/${id}/steps/${stepId}/status`,
			body: JSON.stringify(body),
			headers: { "content-type": "application/json" },
		});
	const next = (id = pathId) =>
		app.inject({ method: "GET", url: `/paths/${id}/next` });
	const saved = async () =>
		(await app.inject({ method: "GET", url: `/profiles/${profileId}/path` }))
			.json<{ steps: Step[] }>()
			.steps.map((s) => [s.position, s.skillName, s.status]);
	return { app, profileId, pathId, mark, skip, move, setStatus, next, saved };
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
			hoursSkipped: 0,
			percentSkipped: 0,
		});
		const saved = await app.inject({
			method: "GET",
			url: `/profiles/${profileId}/path`,
		});
		expect(saved.json().steps[0].status).toBe("done");
	});

	it("skips a step, which leaves the hours left and the percent", async () => {
		const { mark, skip } = await startWithPath();
		await mark("done", 1);

		const res = await skip(2, { confirm: true });

		expect(res.json().steps[1].status).toBe("skipped");
		expect(res.json().summary).toEqual({
			percentDone: 26,
			hoursLeft: 45,
			weeksLeft: 5,
			// Docker's 24 of the 85 hours: 28.2%.
			hoursSkipped: 24,
			percentSkipped: 28,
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

describe("POST /paths/:id/steps/:stepId/skip on a goal step (D28)", () => {
	it("refuses without the user's confirmation, and leaves the step as it was", async () => {
		const { mark, skip, saved } = await startWithPath();

		const noBody = await mark("skip", 2);
		const notConfirmed = await skip(2, { confirm: false });

		expect(noBody.statusCode).toBe(409);
		expect(noBody.json()).toEqual({
			statusCode: 409,
			error: "Conflict",
			message: "Docker is a goal skill: skip it only after the user confirms",
			kind: "needs-confirmation",
		});
		expect(notConfirmed.statusCode).toBe(409);
		expect(await saved()).toEqual([
			[1, "DevOps", "todo"],
			[2, "Docker", "todo"],
			[3, "Kubernetes", "todo"],
		]);
	});

	it("skips it once the user confirms", async () => {
		const { skip, saved } = await startWithPath();

		const res = await skip(3, { confirm: true });

		expect(res.statusCode).toBe(200);
		expect((await saved())[2]).toEqual([3, "Kubernetes", "skipped"]);
	});

	it.each([{ confirm: "yes" }, { confirm: true, extra: 1 }])(
		"returns 400 for the body %o",
		async (body) => {
			const { skip } = await startWithPath();

			expect((await skip(2, body)).statusCode).toBe(400);
		},
	);
});

describe("POST /paths/:id/steps/:stepId/move (D28)", () => {
	it("moves a step, keeps every status, and answers with the next step and summary", async () => {
		const { mark, move, saved } = await startWithPath();
		await mark("done", 1);

		const res = await move(2, { to: 1 });

		expect(res.statusCode).toBe(200);
		expect(res.json().next).toMatchObject({ position: 1, skillName: "Docker" });
		expect(res.json().summary).toEqual({
			percentDone: 18,
			hoursLeft: 69,
			weeksLeft: 7,
			hoursSkipped: 0,
			percentSkipped: 0,
		});
		expect(await saved()).toEqual([
			[1, "Docker", "todo"],
			[2, "DevOps", "done"],
			[3, "Kubernetes", "todo"],
		]);
	});

	it("refuses to put a step before a step it needs, or after one that needs it", async () => {
		const { move, saved } = await startWithPath();

		const earlier = await move(3, { to: 1 });
		const later = await move(1, { to: 3 });

		expect(earlier.statusCode).toBe(409);
		expect(earlier.json()).toEqual({
			statusCode: 409,
			error: "Conflict",
			message: "Kubernetes needs DevOps and Docker first",
			kind: "breaks-order",
		});
		expect(later.json().message).toBe("Kubernetes needs DevOps first");
		expect((await saved()).map(([, name]) => name)).toEqual([
			"DevOps",
			"Docker",
			"Kubernetes",
		]);
	});

	it("returns 400 for a place outside the path or a bad body", async () => {
		const { move, pathId } = await startWithPath();

		const outside = await move(1, { to: 4 });

		expect(outside.statusCode).toBe(400);
		expect(outside.json().message).toBe(
			`path ${pathId} has steps 1 to 3, so a step cannot move to 4`,
		);
		expect((await move(1, { to: 0 })).statusCode).toBe(400);
		expect((await move(1, { to: 1.5 })).statusCode).toBe(400);
		expect((await move(1, {})).statusCode).toBe(400);
	});

	it("returns 404 for a path or a step that does not exist", async () => {
		const { move, pathId } = await startWithPath();

		const noPath = await move(1, { to: 2 }, missingId);
		const noStep = await move(4, { to: 1 });

		expect(noPath.json().message).toBe(`path ${missingId} does not exist`);
		expect(noStep.statusCode).toBe(404);
		expect(noStep.json().message).toBe(`path ${pathId} has no step 4`);
	});
});

describe("PUT /paths/:id/steps/:stepId/status (D40)", () => {
	it("sets a step in progress, saves it, and answers with the path, the next step and the summary", async () => {
		const { setStatus, saved } = await startWithPath();

		const res = await setStatus(2, { status: "in-progress" });

		expect(res.statusCode).toBe(200);
		expect(res.json().steps[1]).toMatchObject({
			position: 2,
			skillName: "Docker",
			status: "in-progress",
		});
		expect(res.json().next).toMatchObject({ position: 1, skillName: "DevOps" });
		expect(res.json().summary).toMatchObject({ percentDone: 0, hoursLeft: 85 });
		expect(await saved()).toEqual([
			[1, "DevOps", "todo"],
			[2, "Docker", "in-progress"],
			[3, "Kubernetes", "todo"],
		]);
	});

	it("sets done, and back to todo, from any status, a skipped step included", async () => {
		const { mark, setStatus, saved } = await startWithPath();
		await mark("skip", 1);

		expect((await setStatus(3, { status: "done" })).statusCode).toBe(200);
		const reopened = await setStatus(1, { status: "todo" });

		expect(reopened.json().next).toMatchObject({ skillName: "DevOps" });
		expect(await saved()).toEqual([
			[1, "DevOps", "todo"],
			[2, "Docker", "todo"],
			[3, "Kubernetes", "done"],
		]);
	});

	it("refuses skipped and unknown statuses with 400, as a skip has its own route", async () => {
		const { setStatus, saved } = await startWithPath();

		for (const body of [{ status: "skipped" }, { status: "started" }, {}]) {
			expect((await setStatus(1, body)).statusCode).toBe(400);
		}
		expect((await saved()).map(([, , status]) => status)).toEqual([
			"todo",
			"todo",
			"todo",
		]);
	});

	it("returns 404 for a step or a path that does not exist", async () => {
		const { setStatus } = await startWithPath();
		const missing = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";

		expect((await setStatus(4, { status: "done" })).json()).toMatchObject({
			statusCode: 404,
		});
		expect(
			(await setStatus(1, { status: "done" }, missing)).json(),
		).toMatchObject({
			statusCode: 404,
			message: `path ${missing} does not exist`,
		});
	});
});

describe("a step change to a path that is not the newest (D43)", () => {
	async function startReplanned() {
		const started = await startWithPath();
		const replanned = await started.app.inject({
			method: "POST",
			url: `/profiles/${started.profileId}/path/replan`,
		});
		expect(replanned.statusCode).toBe(201);
		return { ...started, newestId: replanned.json<{ id: string }>().id };
	}

	it("is refused by each route with a 409 stale-path, and changes neither version", async () => {
		const { pathId, mark, move, setStatus, next, saved } =
			await startReplanned();
		const newestBefore = await saved();
		const oldBefore = (await next(pathId)).json();

		const answers = [
			await mark("done", 1),
			await mark("skip", 1),
			await move(2, { to: 1 }),
			await setStatus(1, { status: "in-progress" }),
		];

		for (const res of answers) {
			expect(res.statusCode).toBe(409);
			expect(res.json()).toEqual({
				statusCode: 409,
				error: "Conflict",
				message: `path ${pathId} is not the newest version: the path changed since it was read`,
				kind: "stale-path",
			});
		}
		expect(await saved()).toEqual(newestBefore);
		expect((await next(pathId)).json()).toEqual(oldBefore);
	});

	it("still changes the newest path, and an old one can still be read", async () => {
		const { pathId, newestId, mark, next, saved } = await startReplanned();

		const res = await mark("done", 1, newestId);

		expect(res.statusCode).toBe(200);
		expect((await saved())[0]).toEqual([1, "DevOps", "done"]);
		expect((await next(pathId)).statusCode).toBe(200);
	});
});

describe("GET /paths/:id/next", () => {
	it("moves forward as steps are done or skipped, and gives null at the end", async () => {
		const { mark, skip, next } = await startWithPath();

		expect(nextName((await next()).json())).toBe("DevOps");
		await mark("done", 1);
		expect(nextName((await next()).json())).toBe("Docker");
		await skip(2, { confirm: true });
		expect(nextName((await next()).json())).toBe("Kubernetes");
		await mark("done", 3);

		const end = await next();
		expect(end.statusCode).toBe(200);
		expect(end.json()).toEqual({
			next: null,
			summary: {
				percentDone: 100,
				hoursLeft: 0,
				weeksLeft: 0,
				hoursSkipped: 24,
				percentSkipped: 28,
			},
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
				tasks: { done: 0, total: 2, percent: 0, currentLevel: 1 },
			},
			summary: {
				percentDone: 0,
				hoursLeft: 85,
				weeksLeft: 9,
				hoursSkipped: 0,
				percentSkipped: 0,
			},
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
