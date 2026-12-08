import { afterEach, describe, expect, it } from "vitest";
import { aiCallsSchema } from "../../src/api/schemas.js";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const apps: ReturnType<typeof buildApp>[] = [];

afterEach(async () => {
	await Promise.all(apps.splice(0).map((app) => app.close()));
});

const logged = (feature: string, outcome: string, reason: string | null) => ({
	feature,
	at: expect.stringMatching(/^2\d{3}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
	ms: expect.any(Number),
	outcome,
	reason,
});

describe("GET /ai/calls (D39)", () => {
	it("lists the routes' and the coach's AI calls, newest first", async () => {
		const app = buildApp({
			db: openDatabase(":memory:"),
			dataset,
			llm: createFakeClient(
				{ error: { kind: "disabled" } },
				{ answer: { pieces: ["Write a workflow file that runs one test."] } },
				{ agent: { reply: "DevOps comes first: Docker builds on it." } },
			),
		});
		apps.push(app);
		const calls = async () =>
			(await app.inject({ method: "GET", url: "/ai/calls" })).json();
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
		const id = profile.json<{ id: string }>().id;
		// A path for a user with no skills asks the AI nothing.
		await app.inject({ method: "POST", url: `/profiles/${id}/path` });
		expect(await calls()).toEqual({ calls: [] });

		await app.inject({ method: "POST", url: `/profiles/${id}/standup` });
		await app.inject({ method: "POST", url: `/profiles/${id}/standup` });
		await app.inject({
			method: "POST",
			url: `/profiles/${id}/agent`,
			body: { message: "Why DevOps first?", confirmedSkips: [] },
		});

		expect(await calls()).toEqual({
			calls: [
				logged("negotiator", "ok", null),
				logged("standup", "ok", null),
				logged("standup", "fallback", "disabled"),
			],
		});
	});

	it("answers with at most the 50 calls the log keeps", () => {
		const one = {
			feature: "standup",
			at: "2026-12-08T15:00:00.000Z",
			ms: 0,
			outcome: "ok",
			reason: null,
		};
		const calls = (n: number) => ({
			calls: Array.from({ length: n }, () => one),
		});

		expect(aiCallsSchema.safeParse(calls(50)).success).toBe(true);
		expect(aiCallsSchema.safeParse(calls(51)).success).toBe(false);
	});

	it("starts empty for each app", async () => {
		const app = buildApp({
			db: openDatabase(":memory:"),
			dataset,
			llm: createFakeClient({ error: { kind: "disabled" } }),
		});
		apps.push(app);

		const res = await app.inject({ method: "GET", url: "/ai/calls" });

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ calls: [] });
	});
});
