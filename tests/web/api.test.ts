import { describe, expect, it } from "vitest";
import { createApi, type FetchLike } from "../../src/web/api.js";

type Sent = { url: string; init: Parameters<FetchLike>[1] };

/** A fetch that answers with this status and body, and keeps what was sent. */
function fakeFetch(status: number, body: unknown) {
	const sent: Sent[] = [];
	const fetchFn: FetchLike = async (url, init) => {
		sent.push({ url, init });
		return {
			status,
			ok: status >= 200 && status < 300,
			json: async () => body,
		};
	};
	return { api: createApi(fetchFn), sent };
}

const profile = {
	id: "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60",
	name: "Sam",
	yearsOfExperience: 2,
	weeklyHours: 10,
	skills: [],
	goal: { kind: "role", roleId: "devops-engineer" },
	gapChoices: [],
};

describe("createApi (D32)", () => {
	it("gives the AI status from GET /status", async () => {
		const { api, sent } = fakeFetch(200, { ai: "on" });

		expect(await api.status()).toEqual({ ok: true, value: "on" });
		expect(sent).toEqual([{ url: "/status", init: { method: "GET" } }]);
	});

	it("sends a body as JSON", async () => {
		const { api, sent } = fakeFetch(201, profile);
		const { id: _, gapChoices: __, ...newProfile } = profile;

		const result = await api.createProfile({
			...newProfile,
			goal: { kind: "role", roleId: "devops-engineer" },
		});

		expect(result).toEqual({ ok: true, value: profile });
		expect(sent[0]).toEqual({
			url: "/profiles",
			init: {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					...newProfile,
					goal: { kind: "role", roleId: "devops-engineer" },
				}),
			},
		});
	});

	it("puts the profile id in the path, encoded", async () => {
		const { api, sent } = fakeFetch(200, profile);

		await api.saveSkills("a/b", []);
		await api.saveGoal(profile.id, { kind: "stack", skillIds: [13] });
		await api.saveAbout("a/b", {
			name: "Sam",
			yearsOfExperience: 2,
			weeklyHours: 6,
		});
		await api.talk("a/b", { message: "Hi" });

		expect(sent.map((s) => `${s.init.method} ${s.url}`)).toEqual([
			"PUT /profiles/a%2Fb/skills",
			`PUT /profiles/${profile.id}/goal`,
			"PUT /profiles/a%2Fb/about",
			"POST /profiles/a%2Fb/agent",
		]);
		expect(sent[2]?.init.body).toBe(
			JSON.stringify({ name: "Sam", yearsOfExperience: 2, weeklyHours: 6 }),
		);
	});

	it("gives the server's message for an error answer, and the answer itself", async () => {
		const body = {
			statusCode: 404,
			error: "Not Found",
			message: `profile ${profile.id} does not exist`,
		};
		const { api } = fakeFetch(404, body);

		expect(await api.getProfile(profile.id)).toEqual({
			ok: false,
			status: 404,
			message: `profile ${profile.id} does not exist`,
			body,
		});
	});

	it("calls the gap, path and step routes", async () => {
		const { api, sent } = fakeFetch(500, {});
		const pathId = "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

		await api.gap(profile.id);
		await api.addGapSkill(profile.id, 13, 4);
		await api.removeGapSkill(profile.id, 13);
		await api.getPath(profile.id);
		await api.buildPath(profile.id);
		await api.replan(profile.id);
		await api.setStepStatus(pathId, 2, "in-progress");
		await api.skipStep(pathId, 3, true);

		const p = `/profiles/${profile.id}`;
		expect(sent.map((s) => [`${s.init.method} ${s.url}`, s.init.body])).toEqual(
			[
				[`GET ${p}/gap`, undefined],
				[`POST ${p}/gap/skills`, '{"skillId":13,"targetLevel":4}'],
				[`DELETE ${p}/gap/skills/13`, undefined],
				[`GET ${p}/path`, undefined],
				[`POST ${p}/path`, undefined],
				[`POST ${p}/path/replan`, undefined],
				[`PUT /paths/${pathId}/steps/2/status`, '{"status":"in-progress"}'],
				[`POST /paths/${pathId}/steps/3/skip`, '{"confirm":true}'],
			],
		);
	});

	it("calls the task routes, with the task id encoded (D37)", async () => {
		const { api, sent } = fakeFetch(500, {});

		await api.stepTasks(profile.id, 2);
		await api.setTask(profile.id, "docker-write-dockerfile", true);
		await api.setTask(profile.id, "a/b", false);

		const p = `/profiles/${profile.id}`;
		expect(sent.map((s) => [`${s.init.method} ${s.url}`, s.init.body])).toEqual(
			[
				[`GET ${p}/path/steps/2/tasks`, undefined],
				[`PUT ${p}/tasks/docker-write-dockerfile`, '{"done":true}'],
				[`PUT ${p}/tasks/a%2Fb`, '{"done":false}'],
			],
		);
	});

	it("reads the AI call log (D39)", async () => {
		const calls = {
			calls: [
				{
					feature: "standup",
					at: "2026-12-08T15:00:00.000Z",
					ms: 0,
					outcome: "fallback",
					reason: "disabled",
				},
			],
		};
		const { api, sent } = fakeFetch(200, calls);

		expect(await api.aiCalls()).toEqual({ ok: true, value: calls });
		expect(sent.map((s) => `${s.init.method} ${s.url}`)).toEqual([
			"GET /ai/calls",
		]);
	});

	it("asks for today's standup task and reads it (D38)", async () => {
		const today = {
			position: 2,
			skillName: "Docker",
			minutes: 20,
			task: "Read the official intro to Docker for 20 minutes.",
			partOf: null,
			meta: { source: "fallback", note: "AI is not available right now." },
		};
		const { api, sent } = fakeFetch(200, today);

		expect(await api.standup(profile.id)).toEqual({ ok: true, value: today });
		expect(sent.map((s) => [`${s.init.method} ${s.url}`, s.init.body])).toEqual(
			[[`POST /profiles/${profile.id}/standup`, undefined]],
		);
	});

	it("sends a message to the coach and reads its answer", async () => {
		const answer = {
			reply: "Linux is in your goal: press the button to confirm.",
			changes: [],
			confirmSkips: [{ skillId: 204, skillName: "Linux" }],
			meta: { source: "ai" },
		};
		const { api, sent } = fakeFetch(200, answer);
		const message = { message: "Skip Linux.", confirmedSkips: [] };

		expect(await api.talk(profile.id, message)).toEqual({
			ok: true,
			value: answer,
		});
		expect(sent).toEqual([
			{
				url: `/profiles/${profile.id}/agent`,
				init: {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(message),
				},
			},
		]);
	});

	it("reads the saved chat and clears it (D36)", async () => {
		const chat = {
			turns: [{ role: "user", text: "Hi" }],
			more: false,
		};
		const { api, sent } = fakeFetch(200, chat);

		expect(await api.chat("a/b")).toEqual({ ok: true, value: chat });
		await api.clearChat(profile.id);

		expect(sent).toEqual([
			{ url: "/profiles/a%2Fb/agent/messages", init: { method: "GET" } },
			{
				url: `/profiles/${profile.id}/agent/messages`,
				init: { method: "DELETE" },
			},
		]);
	});

	it("says the status when an error answer has no message", async () => {
		const { api } = fakeFetch(502, "Bad Gateway");

		expect(await api.catalog()).toEqual({
			ok: false,
			status: 502,
			message: "the server answered with status 502",
			body: "Bad Gateway",
		});
	});

	it("refuses an answer that does not fit the schema", async () => {
		const { api } = fakeFetch(200, { ai: "maybe" });

		expect(await api.status()).toEqual({
			ok: false,
			status: 200,
			message: "the server's answer was not what the page expected",
		});
	});

	it("gives status 0 when the server cannot be reached", async () => {
		const api = createApi(async () => {
			throw new TypeError("Failed to fetch");
		});

		expect(await api.catalog()).toEqual({
			ok: false,
			status: 0,
			message: "the server could not be reached",
		});
	});

	it("handles an answer that is not JSON", async () => {
		const api = createApi(async () => ({
			status: 500,
			ok: false,
			json: async () => {
				throw new SyntaxError("Unexpected token");
			},
		}));

		expect(await api.understandGoal("a blog")).toMatchObject({
			ok: false,
			status: 500,
		});
	});
});
