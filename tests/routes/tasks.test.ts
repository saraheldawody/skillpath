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

type Summary = {
	done: number;
	total: number;
	percent: number | null;
	currentLevel: number;
};
type StepTasks = {
	position: number;
	status: string;
	summary: Summary;
	tasks: { id: string; status: string }[];
};
type PathBody = {
	id: string;
	version: number;
	steps: {
		position: number;
		skillName: string;
		status: string;
		tasks: Summary;
	}[];
};

// Docker 0 -> 3 is step 2: two tasks for level 1 -> 2, then two for 2 -> 3.
const [run, write, compose, volume] = [
	"docker-run-official-image",
	"docker-write-dockerfile",
	"docker-compose-app-and-db",
	"docker-persist-with-volume",
];

const newProfile = {
	name: "Sam",
	yearsOfExperience: 1,
	weeklyHours: 10,
	skills: [],
	goal: { kind: "stack", skillIds: [88, 13] },
};

/** An app with a profile and its path: DevOps 0 -> 2, Docker 0 -> 3, Kubernetes 0 -> 3. */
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
		body: newProfile,
	});
	const profileId = profile.json<{ id: string }>().id;
	await app.inject({ method: "POST", url: `/profiles/${profileId}/path` });

	const setTask = (taskId: string, done: boolean | object, id = profileId) =>
		app.inject({
			method: "PUT",
			url: `/profiles/${id}/tasks/${taskId}`,
			body: typeof done === "boolean" ? { done } : done,
		});
	const stepTasks = (stepId: number | string, id = profileId) =>
		app.inject({
			method: "GET",
			url: `/profiles/${id}/path/steps/${stepId}/tasks`,
		});
	const path = async () =>
		(
			await app.inject({ method: "GET", url: `/profiles/${profileId}/path` })
		).json<PathBody>();
	return { app, profileId, setTask, stepTasks, path };
}

const statuses = (body: StepTasks) =>
	body.tasks.map((t) => `${t.id}:${t.status}`);

describe("GET /profiles/:id/path with tasks (D37)", () => {
	it("gives each step its task summary", async () => {
		const { path } = await startWithPath();

		expect((await path()).steps.map((s) => [s.skillName, s.tasks])).toEqual([
			["DevOps", { done: 0, total: 2, percent: 0, currentLevel: 1 }],
			["Docker", { done: 0, total: 4, percent: 0, currentLevel: 1 }],
			["Kubernetes", { done: 0, total: 4, percent: 0, currentLevel: 1 }],
		]);
	});

	it("gives percent null to a step with no tasks: one that ends at level 1", async () => {
		// Every skill has tasks, but no task can unlock level 1.
		const { app, profileId } = await startWithPath();
		await app.inject({
			method: "POST",
			url: `/profiles/${profileId}/gap/skills`,
			body: { skillId: 233, targetLevel: 1 },
		});
		const replanned = await app.inject({
			method: "POST",
			url: `/profiles/${profileId}/path/replan`,
		});

		const git = replanned
			.json<PathBody>()
			.steps.find((s) => s.skillName === "Git");

		expect(git?.tasks).toEqual({
			done: 0,
			total: 0,
			percent: null,
			currentLevel: 0,
		});
	});
});

describe("GET /profiles/:id/path/steps/:stepId/tasks (D37)", () => {
	it("lists the step's tasks in order, with statuses, the summary and the step's status", async () => {
		const { stepTasks } = await startWithPath();

		const res = await stepTasks(2);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			position: 2,
			status: "todo",
			summary: { done: 0, total: 4, percent: 0, currentLevel: 1 },
			tasks: [
				{
					id: run,
					description:
						"Run a database container from an official image, map its port, and connect to it from your machine.",
					requiredLevel: 1,
					unlocksLevel: 2,
					status: "available",
				},
				expect.objectContaining({ id: write, status: "available" }),
				expect.objectContaining({ id: compose, status: "locked" }),
				expect.objectContaining({ id: volume, status: "locked" }),
			],
		});
	});

	it("returns 404 for a step, profile or path that does not exist, and 400 for a bad step id", async () => {
		const { app, stepTasks } = await startWithPath();
		const noPath = (
			await app.inject({ method: "POST", url: "/profiles", body: newProfile })
		).json<{ id: string }>().id;

		expect((await stepTasks(4)).json()).toMatchObject({
			statusCode: 404,
			message: "the path has no step 4",
		});
		expect((await stepTasks(1, missingId)).json()).toMatchObject({
			statusCode: 404,
			message: `profile ${missingId} does not exist`,
		});
		expect((await stepTasks(1, noPath)).json()).toMatchObject({
			statusCode: 404,
			message: `profile ${noPath} has no path yet; POST /profiles/${noPath}/path builds one`,
		});
		expect((await stepTasks("first")).statusCode).toBe(400);
	});
});

describe("PUT /profiles/:id/tasks/:taskId (D37)", () => {
	it("checks a task and answers with the step's new task list and summary", async () => {
		const { setTask, path } = await startWithPath();

		const res = await setTask(write, true);

		expect(res.statusCode).toBe(200);
		const body = res.json<StepTasks>();
		// The step's first checked task starts it (D40).
		expect(body).toMatchObject({
			position: 2,
			status: "in-progress",
			summary: { done: 1, total: 4, percent: 25, currentLevel: 1 },
		});
		expect(statuses(body)).toEqual([
			`${run}:available`,
			`${write}:done`,
			`${compose}:locked`,
			`${volume}:locked`,
		]);
		expect((await path()).steps[1]).toMatchObject({
			status: "in-progress",
			tasks: body.summary,
		});
	});

	it("unlocks the next level when every task up to it is done", async () => {
		const { setTask } = await startWithPath();

		await setTask(write, true);
		const body = (await setTask(run, true)).json<StepTasks>();

		expect(body.summary).toMatchObject({ done: 2, currentLevel: 2 });
		expect(statuses(body).slice(2)).toEqual([
			`${compose}:available`,
			`${volume}:available`,
		]);
	});

	it("gives the same answer when the same value is sent twice", async () => {
		const { setTask } = await startWithPath();

		const first = await setTask(write, true);
		const again = await setTask(write, true);
		const off = await setTask(run, false);

		expect(again.statusCode).toBe(200);
		expect(again.json()).toEqual(first.json());
		expect(off.json<StepTasks>().summary.done).toBe(1);
	});

	it("refuses a locked task with 409 and a clear message, and saves nothing", async () => {
		const { setTask, stepTasks } = await startWithPath();

		const res = await setTask(compose, true);

		expect(res.statusCode).toBe(409);
		expect(res.json()).toEqual({
			statusCode: 409,
			error: "Conflict",
			message:
				"This task needs Docker level 2, and you are at level 1. Finish the tasks before it first.",
			kind: "locked",
		});
		expect((await stepTasks(2)).json<StepTasks>().summary.done).toBe(0);
	});

	it("returns 404 for a task or profile that does not exist, or a task not on the path", async () => {
		const { app, setTask } = await startWithPath();
		const noPath = (
			await app.inject({ method: "POST", url: "/profiles", body: newProfile })
		).json<{ id: string }>().id;

		expect((await setTask("docker-fly", true)).json()).toEqual({
			statusCode: 404,
			error: "Not Found",
			message: "task docker-fly does not exist",
		});
		expect((await setTask(write, true, missingId)).json()).toMatchObject({
			statusCode: 404,
			message: `profile ${missingId} does not exist`,
		});
		expect((await setTask("linux-manage-service", true)).json()).toMatchObject({
			statusCode: 404,
			message: "task linux-manage-service is not part of any step of this path",
		});
		expect((await setTask(write, true, noPath)).json()).toMatchObject({
			statusCode: 404,
			message: `profile ${noPath} has no path yet; POST /profiles/${noPath}/path builds one`,
		});
	});

	it("returns 400 for a body without a done true or false", async () => {
		const { setTask } = await startWithPath();

		expect((await setTask(write, { done: "yes" })).statusCode).toBe(400);
		expect((await setTask(write, {})).statusCode).toBe(400);
		expect((await setTask(write, { done: true, more: 1 })).statusCode).toBe(
			400,
		);
	});

	it("marks the step done when its last task is checked", async () => {
		const { setTask, path } = await startWithPath();

		for (const id of [run, write, compose]) await setTask(id, true);
		const last = (await setTask(volume, true)).json<StepTasks>();

		expect(last).toMatchObject({
			status: "done",
			summary: { done: 4, total: 4, percent: 100, currentLevel: 3 },
		});
		expect((await path()).steps.map((s) => s.status)).toEqual([
			"todo",
			"done",
			"todo",
		]);
	});

	it("sets a done step back to in progress when one of its tasks is unchecked (D40)", async () => {
		const { setTask, path } = await startWithPath();
		for (const id of [run, write, compose, volume]) await setTask(id, true);

		const res = (await setTask(run, false)).json<StepTasks>();

		expect(res).toMatchObject({
			status: "in-progress",
			summary: { done: 3, percent: 75, currentLevel: 1 },
		});
		expect((await path()).steps[1]?.status).toBe("in-progress");
	});

	it("keeps a step marked done by hand done when a task is checked", async () => {
		const { app, setTask, path } = await startWithPath();
		const pathId = (await path()).id;
		await app.inject({ method: "POST", url: `/paths/${pathId}/steps/2/done` });

		const res = (await setTask(write, true)).json<StepTasks>();

		expect(res).toMatchObject({ status: "done", summary: { done: 1 } });
	});

	it("keeps finished tasks after a replan", async () => {
		const { app, profileId, setTask, path } = await startWithPath();
		await setTask(write, true);
		await setTask(run, true);

		const replanned = await app.inject({
			method: "POST",
			url: `/profiles/${profileId}/path/replan`,
		});

		expect(replanned.statusCode).toBe(201);
		const after = await path();
		expect(after.version).toBe(2);
		expect(after.steps[1]).toMatchObject({
			skillName: "Docker",
			status: "in-progress",
			tasks: { done: 2, total: 4, percent: 50, currentLevel: 2 },
		});
	});

	it("shows the task summary in the answers of the step routes too", async () => {
		const { app, setTask, path } = await startWithPath();
		await setTask(write, true);
		const pathId = (await path()).id;

		const marked = await app.inject({
			method: "POST",
			url: `/paths/${pathId}/steps/1/done`,
		});

		expect(marked.json<PathBody>().steps[1]?.tasks).toMatchObject({ done: 1 });
	});
});
