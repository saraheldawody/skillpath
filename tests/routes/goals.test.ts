import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { createFakeClient, type FakeReply } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const apps: ReturnType<typeof buildApp>[] = [];

function start(reply: FakeReply) {
	const llm = createFakeClient(reply);
	const app = buildApp({ db: openDatabase(":memory:"), dataset, llm });
	apps.push(app);
	return { app, llm };
}

afterEach(async () => {
	await Promise.all(apps.splice(0).map((app) => app.close()));
});

/** Leaves the body out when there is none, to test a request without one. */
const understand = (app: ReturnType<typeof buildApp>, body?: object) =>
	app.inject({
		method: "POST",
		url: "/goals/understand",
		...(body === undefined ? {} : { body }),
	});

describe("POST /goals/understand (D19)", () => {
	it("returns the AI's suggestions, with meta source ai (D23)", async () => {
		const { app } = start({
			answer: {
				skills: [
					{ skillId: 75, level: 4, why: "the main language" },
					{
						skillId: null,
						customName: "Vector databases",
						level: 2,
						why: "stores embeddings",
					},
				],
			},
		});

		const res = await understand(app, { text: "A RAG chatbot for my team" });

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			meta: { source: "ai" },
			skills: [
				{
					skillId: 75,
					skillName: "Python",
					level: 4,
					why: "the main language",
				},
				{
					customName: "Vector databases",
					level: 2,
					why: "stores embeddings",
					label: "not in skill graph",
				},
			],
		});
	});

	it("returns the fallback, with a note in meta and roles to pick from, when the AI fails", async () => {
		const { app } = start({ error: { kind: "provider-down" } });

		const res = await understand(app, { text: "A RAG chatbot in Python" });

		expect(res.statusCode).toBe(200);
		const body = res.json();
		expect(body).toMatchObject({
			skills: [{ skillName: "RAG" }, { skillName: "Python" }],
			meta: {
				source: "fallback",
				note: expect.stringContaining("Confirm them, or pick a role"),
			},
		});
		expect(body.roles).toHaveLength(dataset.roles.length);
		expect(body.roles[0]).toEqual({
			id: dataset.roles[0]?.id,
			name: dataset.roles[0]?.name,
		});
	});

	it("sends the goal text trimmed", async () => {
		const { app, llm } = start({ error: { kind: "disabled" } });

		await understand(app, { text: "  A RAG chatbot  " });

		expect(llm.requests[0]?.prompt).toContain("<goal>\nA RAG chatbot\n</goal>");
	});

	it.each<{ label: string; body: object | undefined }>([
		{ label: "no text", body: {} },
		{ label: "blank text", body: { text: "   " } },
		{ label: "text of 2001 characters", body: { text: "x".repeat(2001) } },
		{ label: "an extra field", body: { text: "A chatbot", profileId: "x" } },
		{ label: "no body", body: undefined },
	])("returns 400 for $label, without calling the AI", async ({ body }) => {
		const { app, llm } = start({ error: { kind: "disabled" } });

		const res = await understand(app, body);

		expect(res.statusCode).toBe(400);
		expect(llm.requests).toEqual([]);
	});
});
