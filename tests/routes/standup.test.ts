import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { createFakeClient, type FakeReply } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const missingId = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";
const apps: ReturnType<typeof buildApp>[] = [];

afterEach(async () => {
	await Promise.all(apps.splice(0).map((app) => app.close()));
});

const newProfile = {
	name: "Sam",
	yearsOfExperience: 1,
	weeklyHours: 10,
	skills: [],
	goal: { kind: "stack", skillIds: [88, 13] },
};

/** An app whose model gives these replies, with a profile and its path: DevOps, Docker, Kubernetes. */
async function start(reply: FakeReply) {
	const llm = createFakeClient(reply);
	const app = buildApp({ db: openDatabase(":memory:"), dataset, llm });
	apps.push(app);
	const profile = await app.inject({
		method: "POST",
		url: "/profiles",
		body: newProfile,
	});
	const profileId = profile.json<{ id: string }>().id;
	const built = await app.inject({
		method: "POST",
		url: `/profiles/${profileId}/path`,
	});
	const pathId = built.json<{ id: string }>().id;
	const standup = (id = profileId) =>
		app.inject({ method: "POST", url: `/profiles/${id}/standup` });
	return { app, llm, profileId, pathId, standup };
}

describe("POST /profiles/:id/standup (D38)", () => {
	it("gives the AI's 20-minute piece of the next step's current task", async () => {
		// The fake repeats its one reply, whatever asks the model first.
		const { standup, llm } = await start({
			answer: { pieces: ["Write a workflow file that runs one test on push."] },
		});

		const res = await standup();

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			position: 1,
			skillName: "DevOps",
			minutes: 20,
			task: "Write a workflow file that runs one test on push.",
			// The step's tasks go by id within a level: "automate" before "map".
			partOf: {
				id: "devops-automate-tests-on-push",
				description:
					"Set up a pipeline that runs your project's tests on every push and fails the build when a test fails.",
			},
			meta: { source: "ai" },
		});
		expect(llm.requests.at(-1)?.feature).toBe("standup");
	});

	it("falls back to the current task with AI off, and follows the tasks done", async () => {
		const { app, llm, profileId, standup } = await start({
			error: { kind: "disabled" },
		});
		const check = (taskId: string) =>
			app.inject({
				method: "PUT",
				url: `/profiles/${profileId}/tasks/${taskId}`,
				body: { done: true },
			});

		await check("devops-automate-tests-on-push");
		expect((await standup()).json()).toMatchObject({
			position: 1,
			task: "Write down every step it takes to get one of your apps from a commit to running in production, and mark which steps are manual.",
			partOf: { id: "devops-map-release-steps" },
			meta: { source: "fallback" },
		});
		expect(llm.requests.at(-1)?.prompt).toContain(
			"the learner is at level 1 now",
		);

		// The last task of the DevOps step (0 -> 2) finishes it: on to Docker.
		await check("devops-map-release-steps");
		expect((await standup()).json()).toMatchObject({
			position: 2,
			skillName: "Docker",
			partOf: { id: "docker-run-official-image" },
		});
	});

	it("moves to the next step once a step is done", async () => {
		const { app, pathId, standup } = await start({
			error: { kind: "disabled" },
		});
		await app.inject({ method: "POST", url: `/paths/${pathId}/steps/1/done` });

		expect((await standup()).json()).toMatchObject({
			position: 2,
			skillName: "Docker",
			partOf: { id: "docker-run-official-image" },
		});
	});

	it("returns 404 for a profile or path that does not exist, and when nothing is left", async () => {
		const { app, pathId, standup } = await start({
			error: { kind: "disabled" },
		});
		const noPath = (
			await app.inject({ method: "POST", url: "/profiles", body: newProfile })
		).json<{ id: string }>().id;

		expect((await standup(missingId)).json()).toMatchObject({
			statusCode: 404,
			message: `profile ${missingId} does not exist`,
		});
		expect((await standup(noPath)).json()).toMatchObject({
			statusCode: 404,
			message: `profile ${noPath} has no path yet; POST /profiles/${noPath}/path builds one`,
		});
		for (const step of [1, 2, 3]) {
			await app.inject({
				method: "POST",
				url: `/paths/${pathId}/steps/${step}/done`,
			});
		}
		expect((await standup()).json()).toMatchObject({
			statusCode: 404,
			message:
				"every step of the path is done or skipped: there is nothing left for today",
		});
	});
});
