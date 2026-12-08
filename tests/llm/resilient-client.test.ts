import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { defaultMaxCallsPerHour, loadConfig } from "../../src/config.js";
import type { LlmClient, LlmRequest, LlmResult } from "../../src/llm/client.js";
import { createLlmClient } from "../../src/llm/create-client.js";
import { createFakeClient, type FakeReply } from "../../src/llm/fake-client.js";
import {
	budgetWindowMs,
	createResilientClient,
	type LlmLog,
} from "../../src/llm/resilient-client.js";

// Fake timers drive the waits and the circuit's 60 s, so no test really waits.

type LogLine = {
	level: "info" | "warn";
	fields: Record<string, unknown>;
	message: string;
};

function collectingLog() {
	const lines: LogLine[] = [];
	const log: LlmLog = {
		info: (fields, message) => lines.push({ level: "info", fields, message }),
		warn: (fields, message) => lines.push({ level: "warn", fields, message }),
	};
	return { log, lines };
}

/** A resilient client around a fake that gives these replies. */
function setup(first: FakeReply, ...rest: FakeReply[]) {
	return capped(defaultMaxCallsPerHour, first, ...rest);
}

/** The same, with its own cap on calls an hour (D43). */
function capped(
	maxCallsPerHour: number,
	first: FakeReply,
	...rest: FakeReply[]
) {
	const fake = createFakeClient(first, ...rest);
	const { log, lines } = collectingLog();
	const client = createResilientClient(fake, { log, maxCallsPerHour });
	return { fake, lines, client };
}

const schema = z.object({ text: z.string() });
const ask = (client: LlmClient, prompt = "Say hi.") =>
	client.generate({ feature: "test", schema, system: "Be brief.", prompt });

/** Runs every wait the call schedules, then gives its result. */
async function settled<T>(call: Promise<T>): Promise<T> {
	await vi.runAllTimersAsync();
	return call;
}

const hi = { answer: { text: "Hi!" } };
const hiResult = { ok: true, value: { text: "Hi!" } };
const down = { error: { kind: "provider-down" } } as const;
const downResult = { ok: false, error: { kind: "provider-down" } };
const circuitOpenResult = { ok: false, error: { kind: "circuit-open" } };

beforeEach(() => {
	vi.useFakeTimers();
	// No jitter, unless a test says otherwise: waits are exactly 500 and 1500 ms.
	vi.spyOn(Math, "random").mockReturnValue(0.5);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("retries (D17)", () => {
	it("retries an outage, then gives the success", async () => {
		const { client, fake } = setup({ error: { kind: "timeout" } }, hi);

		expect(await settled(ask(client))).toEqual(hiResult);
		expect(fake.requests).toHaveLength(2);
	});

	it.each(["timeout", "rate-limit", "provider-down"] as const)(
		"gives up on %s after 2 retries, with that error",
		async (kind) => {
			const { client, fake } = setup({ error: { kind } });

			expect(await settled(ask(client))).toEqual({
				ok: false,
				error: { kind },
			});
			expect(fake.requests).toHaveLength(3);
		},
	);

	it.each([
		[0, 400, 1200],
		[0.5, 500, 1500],
		[0.9999, 600, 1800],
	])(
		"with random %d, waits %i ms, then %i ms",
		async (random, first, second) => {
			vi.mocked(Math.random).mockReturnValue(random);
			const { client, fake } = setup(down);

			const call = ask(client);
			await vi.advanceTimersByTimeAsync(first - 1);
			expect(fake.requests).toHaveLength(1);
			await vi.advanceTimersByTimeAsync(1);
			expect(fake.requests).toHaveLength(2);
			await vi.advanceTimersByTimeAsync(second - 1);
			expect(fake.requests).toHaveLength(2);
			await vi.advanceTimersByTimeAsync(1);
			expect(fake.requests).toHaveLength(3);
			expect(await call).toEqual(downResult);
		},
	);

	it.each([{ kind: "rejected", status: 401 }, { kind: "disabled" }] as const)(
		"does not retry %o",
		async (error) => {
			const { client, fake } = setup({ error });

			// No timers run: a retry would wait forever.
			expect(await ask(client)).toEqual({ ok: false, error });
			expect(fake.requests).toHaveLength(1);
		},
	);
});

describe("repair (D17)", () => {
	it("calls again once, adding what was wrong to the prompt", async () => {
		const { client, fake } = setup({ answer: { text: 42 } }, hi);

		// No timers run: the repair does not wait.
		expect(await ask(client, "Say hi.")).toEqual(hiResult);
		expect(fake.requests).toEqual([
			{ feature: "test", system: "Be brief.", prompt: "Say hi." },
			{
				feature: "test",
				system: "Be brief.",
				prompt:
					"Say hi.\n\nYour last answer did not match the schema: the answer did not match the schema. Reply again.",
			},
		]);
	});

	it("repairs only once", async () => {
		const invalid = { kind: "invalid-output", detail: "not JSON" } as const;
		const { client, fake } = setup({ error: invalid });

		expect(await ask(client)).toEqual({ ok: false, error: invalid });
		expect(fake.requests).toHaveLength(2);
	});

	it("still retries an outage after the repair, keeping the repair note", async () => {
		const { client, fake } = setup(
			{ answer: { text: 42 } },
			{ error: { kind: "timeout" } },
			hi,
		);

		expect(await settled(ask(client))).toEqual(hiResult);
		expect(fake.requests).toHaveLength(3);
		expect(fake.requests[2]?.prompt).toContain("Reply again.");
	});
});

describe("circuit breaker (D17)", () => {
	it("opens after 3 failures in a row: then answers circuit-open at once, without calling the AI", async () => {
		const { client, fake, lines } = setup(down);

		expect(await settled(ask(client))).toEqual(downResult);
		expect(fake.requests).toHaveLength(3);
		expect(lines).toContainEqual({
			level: "warn",
			fields: { openMs: 60_000 },
			message: "LLM circuit open after 3 failures in a row",
		});

		expect(await ask(client)).toEqual(circuitOpenResult);
		expect(await ask(client)).toEqual(circuitOpenResult);
		expect(fake.requests).toHaveLength(3);
	});

	it("closes after the wait, when the trial call gets an answer", async () => {
		const { client, fake, lines } = setup(down, down, down, hi);

		await settled(ask(client));
		await vi.advanceTimersByTimeAsync(59_999);
		expect(await ask(client)).toEqual(circuitOpenResult);

		await vi.advanceTimersByTimeAsync(1);
		expect(await ask(client)).toEqual(hiResult);
		expect(await ask(client)).toEqual(hiResult);
		expect(fake.requests).toHaveLength(5);
		expect(lines).toContainEqual({
			level: "info",
			fields: {},
			message: "LLM circuit closed: the trial call got an answer",
		});
	});

	it("opens again for 60 s when the trial call fails, without retrying it", async () => {
		const { client, fake } = setup(down);

		await settled(ask(client));
		await vi.advanceTimersByTimeAsync(60_000);
		expect(await ask(client)).toEqual(downResult);
		expect(fake.requests).toHaveLength(4);

		await vi.advanceTimersByTimeAsync(59_999);
		expect(await ask(client)).toEqual(circuitOpenResult);
		await vi.advanceTimersByTimeAsync(1);
		expect(await ask(client)).toEqual(downResult);
		expect(fake.requests).toHaveLength(5);
	});

	it("lets only one trial call through at a time", async () => {
		const { client, fake } = setup(down, down, down, hi);

		await settled(ask(client));
		await vi.advanceTimersByTimeAsync(60_000);
		const results = await Promise.all([ask(client), ask(client)]);

		expect(results).toEqual([hiResult, circuitOpenResult]);
		expect(fake.requests).toHaveLength(4);
	});

	it("a success resets the count", async () => {
		const { client } = setup(down, down, hi, down, down, hi);

		expect(await settled(ask(client))).toEqual(hiResult);
		expect(await settled(ask(client))).toEqual(hiResult);
	});

	it.each([
		["rejected", { kind: "rejected", status: 400 }, 1],
		["invalid-output", { kind: "invalid-output", detail: "not JSON" }, 2],
	] as const)(
		"a %s answer resets the count too, since the provider answered",
		async (_, error, times) => {
			// The first call fails twice, then ends with this answer (an invalid
			// output is repaired once, so it comes twice). With the count reset,
			// the second call's outage is its first, so it is retried.
			const answers = Array.from({ length: times }, () => ({ error }));
			const { client } = setup(down, down, ...answers, down, hi);

			expect(await settled(ask(client))).toEqual({ ok: false, error });
			expect(await settled(ask(client))).toEqual(hiResult);
		},
	);

	it("an answer that arrives after the circuit opened does not close it", async () => {
		const { log } = collectingLog();
		let calls = 0;
		// "slow" answers after 10 s; anything else fails at once.
		const inner: LlmClient = {
			async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
				calls++;
				if (req.prompt !== "slow") {
					return { ok: false, error: { kind: "provider-down" } };
				}
				await new Promise((resolve) => setTimeout(resolve, 10_000));
				return { ok: true, value: req.schema.parse({ text: "late" }) };
			},
			async runAgent() {
				return { ok: false, error: { kind: "disabled" } };
			},
		};
		const client = createResilientClient(inner, {
			log,
			maxCallsPerHour: defaultMaxCallsPerHour,
		});

		const slow = ask(client, "slow");
		const fail = ask(client, "fail");
		// The failing call's third attempt, at 2 s, opens the circuit.
		await vi.advanceTimersByTimeAsync(2_000);
		expect(await fail).toEqual(downResult);
		await vi.advanceTimersByTimeAsync(8_000);
		expect(await slow).toEqual({ ok: true, value: { text: "late" } });

		expect(await settled(ask(client))).toEqual(circuitOpenResult);
		expect(calls).toBe(4);
	});

	it("with LLM_FAULT=down, the app's fault client also opens the circuit", async () => {
		const { log, lines } = collectingLog();
		const config = loadConfig({
			ANTHROPIC_API_KEY: "test-key-not-real",
			LLM_FAULT: "down",
		});
		const client = createResilientClient(createLlmClient(config.llm), {
			log,
			maxCallsPerHour: config.llm.maxCallsPerHour,
		});

		expect(await settled(ask(client))).toEqual(downResult);
		expect(await ask(client)).toEqual(circuitOpenResult);
		expect(lines.map((line) => line.fields.attempts)).toContain(3);
	});
});

describe("logging (D17)", () => {
	it("logs each call: feature, time in ms, attempts and result kind", async () => {
		const { client, lines } = setup({ error: { kind: "timeout" } }, hi);

		await settled(
			client.generate({
				feature: "path-summary",
				schema,
				system: "",
				prompt: "",
			}),
		);

		expect(lines).toEqual([
			{
				level: "info",
				fields: { feature: "path-summary", ms: 500, attempts: 2, result: "ok" },
				message: "LLM call",
			},
		]);
	});

	it.each([
		[{ kind: "rejected", status: 401 }, { status: 401 }],
		[{ kind: "invalid-output", detail: "not JSON" }, { detail: "not JSON" }],
	] as const)(
		"logs a failure as a warning, with its kind and details: %o",
		async (error, details) => {
			const { client, lines } = setup({ error });

			await ask(client);

			expect(lines.at(-1)).toEqual({
				level: "warn",
				fields: {
					feature: "test",
					ms: 0,
					attempts: error.kind === "invalid-output" ? 2 : 1,
					result: error.kind,
					...details,
				},
				message: "LLM call failed",
			});
		},
	);

	it("logs a call refused by the open circuit with 0 attempts", async () => {
		const { client, lines } = setup(down);

		await settled(ask(client));
		await ask(client);

		expect(lines.at(-1)?.fields).toEqual({
			feature: "test",
			ms: 0,
			attempts: 0,
			result: "circuit-open",
		});
	});

	it("never logs the prompt, the system text or the answer", async () => {
		const { client, lines } = setup(
			{ answer: { text: 42 } },
			{ answer: { text: "Your private answer" } },
		);

		await client.generate({
			feature: "test",
			schema,
			system: "Private system text",
			prompt: "I know Java and live in Cairo",
		});

		const logged = JSON.stringify(lines);
		expect(logged).not.toContain("Private system text");
		expect(logged).not.toContain("Cairo");
		expect(logged).not.toContain("Your private answer");
	});

	it("never logs the key", async () => {
		const key = "test-key-not-real-123";
		const { log, lines } = collectingLog();
		const config = loadConfig({ ANTHROPIC_API_KEY: key });
		const fetch: typeof globalThis.fetch = async () =>
			Response.json(
				{ type: "error", error: { type: "authentication_error" } },
				{ status: 401 },
			);
		const client = createResilientClient(
			createLlmClient(config.llm, { fetch }),
			{ log, maxCallsPerHour: config.llm.maxCallsPerHour },
		);

		expect(await ask(client)).toEqual({
			ok: false,
			error: { kind: "rejected", status: 401 },
		});
		expect(lines).toHaveLength(1);
		expect(JSON.stringify(lines)).not.toContain(key);
	});
});

describe("agent runs (D30)", () => {
	const askAgent = (client: LlmClient) =>
		client.runAgent({
			feature: "negotiator",
			system: "Be brief.",
			messages: [{ role: "user", text: "Hi?" }],
			tools: [],
			maxSteps: 5,
		});
	const replyHi = { agent: { reply: "Hi!" } };

	it("gives the run's answer and logs one line", async () => {
		const { client, lines } = setup(replyHi);

		expect(await askAgent(client)).toEqual({ ok: true, value: "Hi!" });
		expect(lines).toEqual([
			{
				level: "info",
				fields: {
					feature: "negotiator",
					ms: expect.any(Number),
					attempts: 1,
					result: "ok",
				},
				message: "LLM call",
			},
		]);
	});

	it.each([
		down,
		{ error: { kind: "timeout" } },
		{ error: { kind: "invalid-output", detail: "no text" } },
	] as const)("never retries or repairs a run: $error.kind", async (reply) => {
		const { client, fake } = setup(reply, replyHi);

		expect(await askAgent(client)).toEqual({ ok: false, error: reply.error });
		expect(fake.agentRequests).toHaveLength(1);
	});

	it("counts failed runs for the circuit, and answers circuit-open without calling the AI once it is open", async () => {
		const { client, fake } = setup(down);

		for (let i = 0; i < 3; i++) await askAgent(client);
		const whileOpen = await askAgent(client);

		expect(whileOpen).toEqual(circuitOpenResult);
		expect(fake.agentRequests).toHaveLength(3);
		expect(await ask(client)).toEqual(circuitOpenResult);
	});

	it("lets one trial run decide after the circuit's wait", async () => {
		const { client } = setup(down, down, down, replyHi);
		for (let i = 0; i < 3; i++) await askAgent(client);

		await vi.advanceTimersByTimeAsync(60_000);

		expect(await askAgent(client)).toEqual({ ok: true, value: "Hi!" });
		expect(await askAgent(client)).toEqual({ ok: true, value: "Hi!" });
	});
});

describe("the hourly cap on calls (D43)", () => {
	const overBudget = { ok: false, error: { kind: "over-budget" } };
	const askAgent = (client: LlmClient, maxSteps = 5) =>
		client.runAgent({
			feature: "negotiator",
			system: "Be brief.",
			messages: [{ role: "user", text: "Hi?" }],
			tools: [],
			maxSteps,
		});
	const replyHi = { agent: { reply: "Hi!" } };

	it("makes calls up to the cap, then answers over-budget without calling the AI, and logs it", async () => {
		const { client, fake, lines } = capped(2, hi);

		expect(await ask(client)).toEqual(hiResult);
		expect(await ask(client)).toEqual(hiResult);
		expect(await ask(client)).toEqual(overBudget);

		expect(fake.requests).toHaveLength(2);
		expect(lines.at(-1)).toMatchObject({
			level: "warn",
			fields: { feature: "test", attempts: 0, result: "over-budget" },
		});
	});

	it("counts every attempt: a retry stops with over-budget once the cap is used", async () => {
		const { client, fake } = capped(2, down, down, hi);

		expect(await settled(ask(client))).toEqual(overBudget);
		expect(fake.requests).toHaveLength(2);
	});

	it("makes calls again once an hour has passed since the oldest one", async () => {
		const { client } = capped(1, hi);
		await ask(client);

		await vi.advanceTimersByTimeAsync(budgetWindowMs - 1);
		expect(await ask(client)).toEqual(overBudget);
		await vi.advanceTimersByTimeAsync(1);
		expect(await ask(client)).toEqual(hiResult);
	});

	it("counts an agent run as its step limit, and refuses one the cap has too few calls left for", async () => {
		const { client, fake } = capped(6, replyHi, hi);

		expect(await askAgent(client)).toEqual({ ok: true, value: "Hi!" });
		// One call is left, and a run may take 5.
		expect(await askAgent(client)).toEqual(overBudget);
		expect(await ask(client)).toEqual(hiResult);
		expect(await ask(client)).toEqual(overBudget);
		expect(fake.agentRequests).toHaveLength(1);
		expect(fake.requests).toHaveLength(1);
	});

	it("is not an outage: it neither opens the circuit nor takes its trial call", async () => {
		const { client } = capped(3, down, down, down, hi);
		// Three outages use the cap and open the circuit.
		expect(await settled(ask(client))).toEqual(downResult);
		await vi.advanceTimersByTimeAsync(60_000);

		// The circuit would let a trial call through, but the cap is used.
		expect(await ask(client)).toEqual(overBudget);
		await vi.advanceTimersByTimeAsync(budgetWindowMs);

		// The trial call is still there to close the circuit.
		expect(await ask(client)).toEqual(hiResult);
		expect(await ask(client)).toEqual(hiResult);
	});
});
