import { afterEach, describe, expect, it } from "vitest";
import { fallbackReply } from "../../src/agent/negotiator.js";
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

/** An app whose model follows these replies, and a profile with a path: DevOps, Docker, Kubernetes. */
async function start(...replies: FakeReply[]) {
	const llm = createFakeClient(
		replies[0] ?? { error: { kind: "disabled" } },
		...replies.slice(1),
	);
	const app = buildApp({ db: openDatabase(":memory:"), dataset, llm });
	apps.push(app);
	const created = await app.inject({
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
	const id = created.json<{ id: string }>().id;
	await app.inject({ method: "POST", url: `/profiles/${id}/path` });
	const talk = (body: object, profileId = id) =>
		app.inject({ method: "POST", url: `/profiles/${profileId}/agent`, body });
	const steps = async () =>
		(await app.inject({ method: "GET", url: `/profiles/${id}/path` }))
			.json<{ steps: { skillName: string; status: string }[] }>()
			.steps.map((s) => `${s.skillName}:${s.status}`);
	return { app, llm, id, talk, steps };
}

describe("POST /profiles/:id/agent (D30)", () => {
	it("answers with the reply, the changes and meta", async () => {
		const { talk, steps, llm } = await start({
			agent: {
				calls: [
					{ tool: "getPath", input: {} },
					{ tool: "moveStep", input: { skillId: 88, toPosition: 1 } },
					{ tool: "skipStep", input: { skillId: 177 } },
				],
				reply:
					"Kubernetes needs DevOps and Docker first, so it stays last. You know DevOps basics, so I skipped it.",
			},
		});

		const res = await talk({
			message: "Kubernetes first please, and I know DevOps.",
			history: [
				{ role: "user", text: "Hi" },
				{ role: "assistant", text: "Hello!" },
			],
		});

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			reply:
				"Kubernetes needs DevOps and Docker first, so it stays last. You know DevOps basics, so I skipped it.",
			changes: [
				{
					tool: "skipStep",
					skillId: 177,
					skillName: "DevOps",
					summary: "Skipped DevOps",
				},
			],
			confirmSkips: [],
			meta: { source: "ai" },
		});
		expect(llm.toolCalls[1]?.output).toEqual({
			ok: false,
			kind: "breaks-order",
			reason: "Kubernetes needs DevOps and Docker first",
		});
		expect(await steps()).toEqual([
			"DevOps:skipped",
			"Docker:todo",
			"Kubernetes:todo",
		]);
		expect(llm.agentRequests[0]?.messages).toHaveLength(3);
	});

	it("lists a goal skip the rules refused, for the page's button (D32)", async () => {
		const { talk, steps } = await start({
			agent: {
				calls: [{ tool: "skipStep", input: { skillId: 13 } }],
				reply: "Docker is in your goal: press the button to confirm.",
			},
		});

		const res = await talk({ message: "Skip Docker." });

		expect(res.statusCode).toBe(200);
		expect(res.json()).toMatchObject({
			changes: [],
			confirmSkips: [{ skillId: 13, skillName: "Docker" }],
		});
		expect(await steps()).toContain("Docker:todo");
	});

	it("passes the skips confirmed with the button to the tools", async () => {
		const { talk, steps } = await start({
			agent: {
				calls: [{ tool: "skipStep", input: { skillId: 13 } }],
				reply: "Docker is skipped.",
			},
		});

		const res = await talk({
			message: "Yes, skip Docker.",
			confirmedSkips: [13],
		});

		expect(res.json().changes).toMatchObject([{ summary: "Skipped Docker" }]);
		expect(await steps()).toContain("Docker:skipped");
	});

	it("falls back without changing the path when the AI is off", async () => {
		const { talk, steps } = await start({ error: { kind: "disabled" } });

		const res = await talk({ message: "Why Docker first?" });

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			reply: fallbackReply,
			changes: [],
			confirmSkips: [],
			meta: { source: "fallback", note: "AI coach not available right now" },
		});
		expect(await steps()).toEqual([
			"DevOps:todo",
			"Docker:todo",
			"Kubernetes:todo",
		]);
	});

	it("returns 404 for a profile that does not exist, without asking the AI", async () => {
		const { talk, llm } = await start({ agent: { reply: "Hi" } });

		const res = await talk({ message: "Hi" }, missingId);

		expect(res.statusCode).toBe(404);
		expect(llm.agentRequests).toHaveLength(0);
	});

	it.each([
		["no message", {}],
		["an empty message", { message: "  " }],
		["a message that is too long", { message: "a".repeat(2001) }],
		[
			"seven earlier turns",
			{
				message: "Hi",
				history: Array.from({ length: 7 }, () => ({ role: "user", text: "x" })),
			},
		],
		[
			"a turn with another role",
			{ message: "Hi", history: [{ role: "system", text: "x" }] },
		],
		[
			"a skill id that is not a number",
			{ message: "Hi", confirmedSkips: ["13"] },
		],
		["a field it does not know", { message: "Hi", profileId: missingId }],
	])("returns 400 for %s", async (_, body) => {
		const { talk, llm } = await start({ agent: { reply: "Hi" } });

		expect((await talk(body)).statusCode).toBe(400);
		expect(llm.agentRequests).toHaveLength(0);
	});
});
