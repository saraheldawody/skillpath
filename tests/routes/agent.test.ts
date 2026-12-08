import { afterEach, describe, expect, it } from "vitest";
import { fallbackReply } from "../../src/agent/negotiator.js";
import { maxChatHistory, maxShownTurns } from "../../src/api/schemas.js";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import type { LlmClient } from "../../src/llm/client.js";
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
	const chatUrl = (profileId: string) =>
		`/profiles/${profileId}/agent/messages`;
	const chat = async (profileId = id) =>
		(await app.inject({ method: "GET", url: chatUrl(profileId) })).json<{
			turns: (
				| { role: "user"; text: string }
				| { role: "assistant"; answer: { reply: string } }
			)[];
			more: boolean;
		}>();
	/** The chat as "you: ..." and "coach: ..." lines, oldest first. */
	const lines = async (profileId = id) =>
		(await chat(profileId)).turns.map((turn) =>
			turn.role === "user"
				? `you: ${turn.text}`
				: `coach: ${turn.answer.reply}`,
		);
	const steps = async () =>
		(await app.inject({ method: "GET", url: `/profiles/${id}/path` }))
			.json<{ steps: { skillName: string; status: string }[] }>()
			.steps.map((s) => `${s.skillName}:${s.status}`);
	return { app, llm, id, talk, steps, chat, chatUrl, lines };
}

describe("POST /profiles/:id/agent (D30)", () => {
	it("answers with the reply, the changes and meta", async () => {
		const { talk, steps, llm } = await start(
			{ agent: { reply: "Hello!" } },
			{
				agent: {
					calls: [
						{ tool: "getPath", input: {} },
						{ tool: "moveStep", input: { skillId: 88, toPosition: 1 } },
						{ tool: "skipStep", input: { skillId: 177 } },
					],
					reply:
						"Kubernetes needs DevOps and Docker first, so it stays last. You know DevOps basics, so I skipped it.",
				},
			},
		);

		await talk({ message: "Hi" });
		const res = await talk({
			message: "Kubernetes first please, and I know DevOps.",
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
		// The saved chat comes first: Hi, Hello!, then the new message (D36).
		expect(llm.agentRequests[1]?.messages).toHaveLength(3);
	});

	it("checks a task for the user, answers with it, saves it in the chat, and the task list shows it (D42)", async () => {
		const { app, talk, id, steps, chat } = await start({
			agent: {
				calls: [
					{ tool: "getStepTasks", input: { skillId: 13 } },
					{
						tool: "setTaskDone",
						input: { taskId: "docker-write-dockerfile", done: true },
					},
				],
				reply: "Nice: the Dockerfile task is checked.",
			},
		});

		const res = await talk({ message: "I wrote the Dockerfile." });
		const position = (await steps()).indexOf("Docker:in-progress") + 1;
		const tasks = await app.inject({
			method: "GET",
			url: `/profiles/${id}/path/steps/${position}/tasks`,
		});

		expect(res.statusCode).toBe(200);
		const change = {
			tool: "setTaskDone",
			skillId: 13,
			skillName: "Docker",
			summary:
				"Checked the Docker task: Write a Dockerfile for a small Node.js app and run it locally. Docker is now in progress.",
		};
		expect(res.json().changes).toEqual([change]);
		expect((await chat()).turns.at(-1)).toMatchObject({
			role: "assistant",
			answer: { changes: [change] },
		});
		expect(position).toBeGreaterThan(0);
		expect(tasks.json()).toMatchObject({
			status: "in-progress",
			summary: { done: 1, total: 4 },
		});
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
			"earlier turns, which the server keeps itself (D36)",
			{ message: "Hi", history: [{ role: "assistant", text: "I agree." }] },
		],
		[
			"a skill id that is not a number",
			{ message: "Hi", confirmedSkips: ["13"] },
		],
		["a field it does not know", { message: "Hi", profileId: missingId }],
	])("returns 400 for %s, and saves nothing", async (_, body) => {
		const { talk, llm, chat } = await start({ agent: { reply: "Hi" } });

		expect((await talk(body)).statusCode).toBe(400);
		expect(llm.agentRequests).toHaveLength(0);
		expect(await chat()).toEqual({ turns: [], more: false });
	});
});

describe("the saved coach chat (D36)", () => {
	it("saves the message, without the spaces around it, and the whole answer", async () => {
		const { talk, chat } = await start({
			agent: {
				calls: [{ tool: "skipStep", input: { skillId: 13 } }],
				reply: "Docker is in your goal: press the button to confirm.",
			},
		});

		const answer = (await talk({ message: "  Skip Docker.  " })).json();

		expect(await chat()).toEqual({
			turns: [
				{ role: "user", text: "Skip Docker." },
				{ role: "assistant", answer },
			],
			more: false,
		});
		expect(answer.confirmSkips).toEqual([{ skillId: 13, skillName: "Docker" }]);
	});

	it("gives the model the last saved turns, starting with the user's", async () => {
		const { talk, llm } = await start(
			...Array.from({ length: 5 }, (_, i) => ({
				agent: { reply: `answer ${i}` },
			})),
		);

		for (let i = 0; i < 5; i++) await talk({ message: `message ${i}` });

		expect(llm.agentRequests[4]?.messages.map((m) => m.text)).toEqual([
			"message 1",
			"answer 1",
			"message 2",
			"answer 2",
			"message 3",
			"answer 3",
			"message 4",
		]);
		expect(maxChatHistory).toBe(6);
	});

	it("shows a fallback answer, but leaves it and its message out of what the model sees", async () => {
		const { talk, llm, lines } = await start(
			{ agent: { reply: "Hello!" } },
			{ error: { kind: "timeout" } },
			{ agent: { reply: "Docker comes first." } },
		);

		await talk({ message: "Hi" });
		await talk({ message: "Why Docker?" });
		await talk({ message: "Why Docker first?" });

		expect(await lines()).toEqual([
			"you: Hi",
			"coach: Hello!",
			"you: Why Docker?",
			`coach: ${fallbackReply}`,
			"you: Why Docker first?",
			"coach: Docker comes first.",
		]);
		expect(llm.agentRequests[2]?.messages.map((m) => m.text)).toEqual([
			"Hi",
			"Hello!",
			"Why Docker first?",
		]);
	});

	it("gives the page the newest turns, oldest first, and says there are older ones", async () => {
		const { talk, chat } = await start({ error: { kind: "disabled" } });
		const exchanges = maxShownTurns / 2 + 1;

		for (let i = 0; i < exchanges; i++) await talk({ message: `message ${i}` });

		const { turns, more } = await chat();
		expect(turns).toHaveLength(maxShownTurns);
		expect(turns[0]).toEqual({ role: "user", text: "message 1" });
		expect(turns.at(-2)).toEqual({
			role: "user",
			text: `message ${exchanges - 1}`,
		});
		expect(more).toBe(true);
	});

	it("keeps each profile's chat apart", async () => {
		const { app, talk, lines, id } = await start({
			agent: { reply: "Hello!" },
		});
		const other = (
			await app.inject({
				method: "POST",
				url: "/profiles",
				body: {
					name: "Kim",
					yearsOfExperience: 1,
					weeklyHours: 5,
					skills: [],
					goal: { kind: "stack", skillIds: [13] },
				},
			})
		).json<{ id: string }>().id;

		await talk({ message: "Hi from Sam" });
		await talk({ message: "Hi from Kim" }, other);

		expect(await lines(id)).toEqual(["you: Hi from Sam", "coach: Hello!"]);
		expect(await lines(other)).toEqual(["you: Hi from Kim", "coach: Hello!"]);
	});

	it("deletes one profile's chat and answers with it empty", async () => {
		const { app, talk, chat, chatUrl, lines, id } = await start({
			agent: { reply: "Hello!" },
		});
		const other = (
			await app.inject({
				method: "POST",
				url: "/profiles",
				body: {
					name: "Kim",
					yearsOfExperience: 1,
					weeklyHours: 5,
					skills: [],
					goal: { kind: "stack", skillIds: [13] },
				},
			})
		).json<{ id: string }>().id;
		await talk({ message: "Hi" });
		await talk({ message: "Hi" }, other);

		const res = await app.inject({ method: "DELETE", url: chatUrl(id) });

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ turns: [], more: false });
		expect(await chat()).toEqual({ turns: [], more: false });
		expect(await lines(other)).toEqual(["you: Hi", "coach: Hello!"]);
	});

	it.each(["GET", "DELETE"] as const)(
		"%s returns 404 for a profile that does not exist, and 400 for an id that is not a UUID",
		async (method) => {
			const { app, chatUrl } = await start();

			const missing = await app.inject({ method, url: chatUrl(missingId) });
			const notUuid = await app.inject({ method, url: chatUrl("abc") });

			expect(missing.statusCode).toBe(404);
			expect(missing.json().message).toBe(
				`profile ${missingId} does not exist`,
			);
			expect(notUuid.statusCode).toBe(400);
		},
	);
});

describe("one coach answer at a time per profile (D43)", () => {
	/** A coach whose runs wait until the test opens the gate; later runs go through. */
	function gatedCoach() {
		let open = () => {};
		const gate = new Promise<void>((resolve) => {
			open = resolve;
		});
		let started = () => {};
		const firstStarted = new Promise<void>((resolve) => {
			started = resolve;
		});
		let runs = 0;
		const llm: LlmClient = {
			generate: async () => ({ ok: false, error: { kind: "disabled" } }),
			async runAgent() {
				runs++;
				started();
				await gate;
				return { ok: true, value: "Docker comes first." };
			},
		};
		return { llm, open, firstStarted, runs: () => runs };
	}

	async function startGated() {
		const coach = gatedCoach();
		const app = buildApp({
			db: openDatabase(":memory:"),
			dataset,
			llm: coach.llm,
		});
		apps.push(app);
		const newProfile = async () =>
			(
				await app.inject({
					method: "POST",
					url: "/profiles",
					body: {
						name: "Sam",
						yearsOfExperience: 1,
						weeklyHours: 10,
						skills: [],
						goal: { kind: "stack", skillIds: [88, 13] },
					},
				})
			).json<{ id: string }>().id;
		const talk = (profileId: string, message: string) =>
			app.inject({
				method: "POST",
				url: `/profiles/${profileId}/agent`,
				body: { message },
			});
		const said = async (profileId: string) =>
			(
				await app.inject({
					method: "GET",
					url: `/profiles/${profileId}/agent/messages`,
				})
			)
				.json<{ turns: { role: string; text?: string }[] }>()
				.turns.map((turn) => turn.text ?? turn.role);
		return { ...coach, newProfile, talk, said };
	}

	it("refuses a second message while the first is answered, saves nothing for it, and takes the next one", async () => {
		const { open, firstStarted, runs, newProfile, talk, said } =
			await startGated();
		const id = await newProfile();

		const first = talk(id, "Why Docker first?");
		await firstStarted;
		const second = await talk(id, "And Kubernetes?");

		expect(second.statusCode).toBe(409);
		expect(second.json()).toEqual({
			statusCode: 409,
			error: "Conflict",
			message:
				"the coach is still answering your last message: wait for its answer, then send again",
			kind: "busy",
		});
		expect(runs()).toBe(1);

		open();
		expect((await first).statusCode).toBe(200);
		expect((await talk(id, "Thanks!")).statusCode).toBe(200);
		expect(await said(id)).toEqual([
			"Why Docker first?",
			"assistant",
			"Thanks!",
			"assistant",
		]);
	});

	it("does not hold up another profile's coach", async () => {
		const { open, firstStarted, newProfile, talk } = await startGated();
		const sam = await newProfile();
		const alex = await newProfile();

		const first = talk(sam, "Why Docker first?");
		await firstStarted;
		const other = talk(alex, "Why Kubernetes?");
		open();

		expect((await first).statusCode).toBe(200);
		expect((await other).statusCode).toBe(200);
	});
});
