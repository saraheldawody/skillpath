import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "../../src/app.js";
import { defaultMaxCallsPerHour } from "../../src/config.js";
import { openDatabase } from "../../src/db/client.js";
import { createAiSdkClient } from "../../src/llm/ai-sdk-client.js";
import { createResilientClient } from "../../src/llm/resilient-client.js";
import { loadDataset } from "../../src/load-data.js";

// Step 4.5: the agent without a real AI. Only the model is fake: the AI SDK's
// mock model from ai/test. The AI SDK client, the resilient client, the
// negotiator, the tools, the routes and the database are the real ones.

const dataset = loadDataset();
const apps: ReturnType<typeof buildApp>[] = [];

afterEach(async () => {
	await Promise.all(apps.splice(0).map((app) => app.close()));
});

/** A tool result in the prompt the model gets, as the AI SDK writes it. */
const toolMessage = z.object({
	role: z.literal("tool"),
	content: z.array(
		z.object({
			type: z.literal("tool-result"),
			toolName: z.string(),
			output: z.object({ type: z.literal("json"), value: z.unknown() }),
		}),
	),
});

const toolResult = z.union([
	z.object({ ok: z.literal(true) }).loose(),
	z.object({ ok: z.literal(false), reason: z.string() }).loose(),
]);

/** What the newest tool result in the prompt says. */
function lastToolResult(prompt: unknown) {
	const messages = z.array(z.unknown()).parse(prompt);
	const results = messages.flatMap((m) => {
		const parsed = toolMessage.safeParse(m);
		return parsed.success ? parsed.data.content : [];
	});
	const last = results.at(-1);
	if (last === undefined) throw new Error("no tool result in the prompt");
	return toolResult.parse(last.output.value);
}

/** One model turn: call a tool, or answer in words from what the prompt holds. */
type Turn =
	| { readonly call: string; readonly input: unknown }
	| { readonly say: (prompt: unknown) => string };

const usage = {
	inputTokens: {
		total: 10,
		noCache: 10,
		cacheRead: undefined,
		cacheWrite: undefined,
	},
	outputTokens: { total: 5, text: 5, reasoning: undefined },
};

/** A mock model that plays these turns in order, and keeps every prompt it got. */
function scriptedModel(...turns: Turn[]) {
	const prompts: unknown[] = [];
	const model = new MockLanguageModelV4({
		doGenerate: async ({ prompt }) => {
			const turn = turns[prompts.length];
			prompts.push(prompt);
			if (turn === undefined) throw new Error("the script has no more turns");
			if ("call" in turn) {
				return {
					content: [
						{
							type: "tool-call",
							toolCallId: `call_${prompts.length}`,
							toolName: turn.call,
							input: JSON.stringify(turn.input),
						},
					],
					finishReason: { unified: "tool-calls", raw: undefined },
					usage,
					warnings: [],
				};
			}
			return {
				content: [{ type: "text", text: turn.say(prompt) }],
				finishReason: { unified: "stop", raw: undefined },
				usage,
				warnings: [],
			};
		},
	});
	return { model, prompts };
}

/**
 * The app as the server wires it, around the mock model, with a profile whose
 * path is Git, DevOps, Linux, Docker, Kubernetes. Docker needs Linux,
 * Kubernetes needs DevOps (its parent) and Docker.
 */
async function start(...turns: Turn[]) {
	const { model, prompts } = scriptedModel(...turns);
	const quiet = { info: () => {}, warn: () => {} };
	const llm = createResilientClient(
		createAiSdkClient(model, { timeoutMs: 2000 }),
		{ log: quiet, maxCallsPerHour: defaultMaxCallsPerHour },
	);
	const app = buildApp({ db: openDatabase(":memory:"), dataset, llm });
	apps.push(app);
	const created = await app.inject({
		method: "POST",
		url: "/profiles",
		body: {
			name: "Sam",
			yearsOfExperience: 2,
			weeklyHours: 10,
			skills: [],
			goal: { kind: "stack", skillIds: [88, 13, 204, 233] },
		},
	});
	const id = created.json<{ id: string }>().id;
	await app.inject({ method: "POST", url: `/profiles/${id}/path` });
	const path = async () =>
		(await app.inject({ method: "GET", url: `/profiles/${id}/path` })).json<{
			steps: { skillName: string; status: string }[];
		}>();
	const talk = (body: object) =>
		app.inject({ method: "POST", url: `/profiles/${id}/agent`, body });
	return { talk, path, prompts };
}

/** The reply a model gives after a tool call: the refusal reason, or that it is done. */
const replyToResult =
	(done: string) =>
	(prompt: unknown): string => {
		const result = lastToolResult(prompt);
		return result.ok ? done : `I can't do that: ${result.reason}.`;
	};

describe("the agent with the AI SDK's mock model (step 4.5)", () => {
	it("refuses a move that breaks the order: the path does not change, and the reply has the reason", async () => {
		const { talk, path, prompts } = await start(
			{ call: "getPath", input: {} },
			{ call: "moveStep", input: { skillId: 88, toPosition: 1 } },
			{ say: replyToResult("Kubernetes is first now.") },
		);
		const before = await path();

		const res = await talk({ message: "Put Kubernetes first." });

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({
			reply: "I can't do that: Kubernetes needs DevOps and Docker first.",
			changes: [],
			confirmSkips: [],
			meta: { source: "ai" },
		});
		expect(await path()).toEqual(before);
		// The reason came from the tool, through the AI SDK, to the model.
		expect(lastToolResult(prompts[2])).toEqual({
			ok: false,
			kind: "breaks-order",
			reason: "Kubernetes needs DevOps and Docker first",
		});
	});

	it("skips a step with skipStep: the path changes, and the change is listed", async () => {
		const { talk, path } = await start(
			{ call: "skipStep", input: { skillId: 177 } },
			{ say: replyToResult("Done: DevOps is skipped.") },
		);

		const res = await talk({ message: "I know DevOps basics, skip it." });

		expect(res.json()).toEqual({
			reply: "Done: DevOps is skipped.",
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
		expect(
			(await path()).steps.map((s) => `${s.skillName}:${s.status}`),
		).toEqual([
			"Git:todo",
			"DevOps:skipped",
			"Linux:todo",
			"Docker:todo",
			"Kubernetes:todo",
		]);
	});

	it("skips a goal skill only once the user confirmed it with the button", async () => {
		const skipLinux = () => [
			{ call: "skipStep", input: { skillId: 204 } },
			{ say: replyToResult("Done: Linux is skipped.") },
		];
		const asked = await start(...skipLinux());
		const confirmed = await start(...skipLinux());

		const refused = await asked.talk({ message: "Skip Linux." });
		const done = await confirmed.talk({
			message: "Yes, skip Linux.",
			confirmedSkips: [204],
		});

		expect(refused.json()).toMatchObject({
			reply:
				"I can't do that: Linux is a goal skill: skip it only after the user confirms.",
			changes: [],
			confirmSkips: [{ skillId: 204, skillName: "Linux" }],
		});
		expect((await asked.path()).steps[2]?.status).toBe("todo");
		expect(done.json()).toMatchObject({
			reply: "Done: Linux is skipped.",
			changes: [{ summary: "Skipped Linux" }],
			confirmSkips: [],
		});
		expect((await confirmed.path()).steps[2]?.status).toBe("skipped");
	});

	it("refuses input that breaks the tool's schema, and the model can say so", async () => {
		const { talk, path } = await start(
			{ call: "moveStep", input: { skillId: "Kubernetes", toPosition: 1 } },
			{ say: replyToResult("Moved.") },
		);
		const before = await path();

		const res = await talk({ message: "Kubernetes first." });

		expect(res.json().reply).toMatch(
			/^I can't do that: bad input for moveStep/,
		);
		expect(await path()).toEqual(before);
	});
});
