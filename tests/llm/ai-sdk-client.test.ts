import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { secret } from "../../src/config.js";
import {
	anthropicModel,
	createAiSdkClient,
	toLlmError,
} from "../../src/llm/ai-sdk-client.js";
import type { LlmClient, LlmTool } from "../../src/llm/client.js";

// These tests run the real Anthropic provider of the AI SDK. Only fetch is
// fake: it records each request and answers like the Messages API would.
// No network, no real key, no cost.

const testKey = "test-key-not-real";

// Warnings Node emits while this file runs, such as an AI SDK deprecation.
const processWarnings: Error[] = [];
const collectWarning = (warning: Error) => processWarnings.push(warning);
beforeAll(() => {
	process.on("warning", collectWarning);
});
afterAll(() => {
	process.off("warning", collectWarning);
});

type Answer = (signal: AbortSignal | undefined) => Promise<Response>;
type Sent = { url: string; headers: Headers; body: Record<string, unknown> };

/** A client whose fetch gives `answer` and records every request in `sent`. */
function clientAnswering(answer: Answer, timeoutMs = 2000) {
	const sent: Sent[] = [];
	const fakeFetch: typeof fetch = async (input, init) => {
		sent.push({
			url: String(input),
			headers: new Headers(init?.headers),
			body: JSON.parse(String(init?.body)),
		});
		return answer(init?.signal ?? undefined);
	};
	const model = anthropicModel("claude-opus-5-5", secret(testKey), {
		fetch: fakeFetch,
	});
	return { client: createAiSdkClient(model, { timeoutMs }), sent };
}

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});

/** A Messages API reply with this text and stop reason. */
const message =
	(text: string | undefined, stopReason = "end_turn") =>
	async () =>
		json(200, {
			id: "msg_test",
			type: "message",
			role: "assistant",
			model: "claude-opus-5-5",
			content: text === undefined ? [] : [{ type: "text", text }],
			stop_reason: stopReason,
			stop_sequence: null,
			usage: { input_tokens: 10, output_tokens: 5 },
		});

/** A Messages API error reply. */
const apiError = (status: number, type: string) => async () =>
	json(status, { type: "error", error: { type, message: `${type} (test)` } });

const schema = z.object({ text: z.string() });
const ask = (client: LlmClient) =>
	client.generate({
		feature: "test",
		schema,
		system: "Be brief.",
		prompt: "Say hi.",
	});

describe("createAiSdkClient", () => {
	it("returns the parsed value", async () => {
		const { client } = clientAnswering(message('{"text":"Hi!"}'));

		expect(await ask(client)).toEqual({ ok: true, value: { text: "Hi!" } });
	});

	it("sends the schema, the system text and the prompt, with the settings' key", async () => {
		const { client, sent } = clientAnswering(message('{"text":"Hi!"}'));

		await ask(client);

		expect(sent).toHaveLength(1);
		expect(sent[0]?.url).toBe("https://api.anthropic.com/v1/messages");
		expect(sent[0]?.headers.get("x-api-key")).toBe(testKey);
		expect(sent[0]?.body).toMatchObject({
			model: "claude-opus-5-5",
			system: [{ type: "text", text: "Be brief." }],
			messages: [
				{ role: "user", content: [{ type: "text", text: "Say hi." }] },
			],
			output_config: {
				format: {
					type: "json_schema",
					schema: {
						type: "object",
						properties: { text: { type: "string" } },
						required: ["text"],
					},
				},
			},
		});
	});

	it("sends what Claude Opus 5.5 accepts: no forced tool, no temperature", async () => {
		const { client, sent } = clientAnswering(message('{"text":"Hi!"}'));

		await ask(client);

		const body = sent[0]?.body ?? {};
		expect(body).not.toHaveProperty("tool_choice");
		expect(body).not.toHaveProperty("tools");
		expect(body).not.toHaveProperty("temperature");
	});

	it("uses no deprecated AI SDK function (D13)", async () => {
		// The SDK warns only once per process, so this counts every warning
		// since this file started, not just the ones from this call.
		await ask(clientAnswering(message('{"text":"Hi!"}')).client);
		await new Promise((resolve) => setImmediate(resolve));

		expect(
			processWarnings.filter((w) => w.name === "DeprecationWarning"),
		).toEqual([]);
	});
});

describe("createAiSdkClient errors (D14): it returns them, never throws", () => {
	it.each([
		[429, "rate_limit_error", { kind: "rate-limit" }],
		[500, "api_error", { kind: "provider-down" }],
		[502, "api_error", { kind: "provider-down" }],
		[529, "overloaded_error", { kind: "provider-down" }],
		[400, "invalid_request_error", { kind: "rejected", status: 400 }],
		[401, "authentication_error", { kind: "rejected", status: 401 }],
		[403, "permission_error", { kind: "rejected", status: 403 }],
		[404, "not_found_error", { kind: "rejected", status: 404 }],
		[413, "request_too_large", { kind: "rejected", status: 413 }],
	])("HTTP %i (%s) -> %o, after one request", async (status, type, error) => {
		const { client, sent } = clientAnswering(apiError(status, type));

		expect(await ask(client)).toEqual({ ok: false, error });
		expect(sent).toHaveLength(1);
	});

	it("an HTML error page from a proxy -> provider-down", async () => {
		const { client } = clientAnswering(
			async () =>
				new Response("<html>Bad gateway</html>", {
					status: 502,
					headers: { "content-type": "text/html" },
				}),
		);

		expect(await ask(client)).toEqual({
			ok: false,
			error: { kind: "provider-down" },
		});
	});

	it("no connection -> provider-down", async () => {
		const { client } = clientAnswering(async () => {
			const refused = Object.assign(new Error("connect ECONNREFUSED"), {
				code: "ECONNREFUSED",
			});
			throw new TypeError("fetch failed", { cause: refused });
		});

		expect(await ask(client)).toEqual({
			ok: false,
			error: { kind: "provider-down" },
		});
	});

	it("no answer within the timeout -> timeout, and the request is cancelled", async () => {
		let cancelled = false;
		const { client } = clientAnswering(
			(signal) =>
				new Promise((_, reject) => {
					signal?.addEventListener("abort", () => {
						cancelled = true;
						reject(signal.reason);
					});
				}),
			50,
		);

		const started = Date.now();
		const result = await ask(client);

		expect(result).toEqual({ ok: false, error: { kind: "timeout" } });
		expect(cancelled).toBe(true);
		expect(Date.now() - started).toBeLessThan(1000);
	});

	it.each([
		[
			"not JSON",
			message("Sure! Here you go."),
			"the answer was not valid JSON",
		],
		[
			"the wrong shape",
			message('{"text":42}'),
			"the answer did not match the schema",
		],
		[
			"cut off",
			message('{"text":"Hel', "max_tokens"),
			"the answer was cut off at the token limit",
		],
		[
			"a refusal with no text",
			message(undefined, "refusal"),
			"the model returned no answer",
		],
		[
			"a refusal partway through",
			message('{"text":"Hel', "refusal"),
			"the model refused to answer",
		],
	])("an answer that is %s -> invalid-output", async (_, answer, detail) => {
		const { client } = clientAnswering(answer);

		expect(await ask(client)).toEqual({
			ok: false,
			error: { kind: "invalid-output", detail },
		});
	});

	it("does not put the model's text in the detail", async () => {
		const { client } = clientAnswering(message('{"text":"private note"}x'));

		const result = await ask(client);

		expect(JSON.stringify(result)).not.toContain("private note");
	});

	it("anything unexpected -> provider-down", async () => {
		const { client } = clientAnswering(async () => {
			throw new Error("something odd");
		});

		expect(await ask(client)).toEqual({
			ok: false,
			error: { kind: "provider-down" },
		});
	});
});

describe("createAiSdkClient runAgent (D30)", () => {
	/** A Messages API reply in which the model calls a tool. */
	const toolUse = (name: string, input: unknown, id = "toolu_1") =>
		json(200, {
			id: "msg_test",
			type: "message",
			role: "assistant",
			model: "claude-opus-5-5",
			content: [{ type: "tool_use", id, name, input }],
			stop_reason: "tool_use",
			stop_sequence: null,
			usage: { input_tokens: 10, output_tokens: 5 },
		});

	/** A client whose fetch answers each request with `respond`, given its body. */
	function agentClient(
		respond: (
			body: Record<string, unknown>,
			signal: AbortSignal | undefined,
		) => Promise<Response> | Response,
		timeoutMs = 2000,
	) {
		const sent: Record<string, unknown>[] = [];
		const fakeFetch: typeof fetch = async (_, init) => {
			const body = JSON.parse(String(init?.body));
			sent.push(body);
			return respond(body, init?.signal ?? undefined);
		};
		const model = anthropicModel("claude-opus-5-5", secret(testKey), {
			fetch: fakeFetch,
		});
		return { client: createAiSdkClient(model, { timeoutMs }), sent };
	}

	/** A tool that looks a word up; it checks its own input. */
	function lookUp() {
		const inputs: unknown[] = [];
		const input = z.strictObject({ word: z.string() });
		const tool: LlmTool = {
			name: "lookUp",
			description: "Look a word up",
			input,
			execute: async (raw) => {
				inputs.push(raw);
				return input.safeParse(raw).success
					? { ok: true, meaning: "hello" }
					: { ok: false, reason: "word must be text" };
			},
		};
		return { tool, inputs };
	}

	const run = (client: LlmClient, tool: LlmTool, maxSteps = 5) =>
		client.runAgent({
			feature: "test",
			system: "Be brief.",
			messages: [
				{ role: "user", text: "Hi?" },
				{ role: "assistant", text: "Hello." },
				{ role: "user", text: "What does hi mean?" },
			],
			tools: [tool],
			maxSteps,
		});

	const replies = (...answers: (() => Promise<Response>)[]) => {
		let i = 0;
		return () => {
			const answer = answers[Math.min(i++, answers.length - 1)];
			if (answer === undefined) throw new Error("no answer");
			return answer();
		};
	};

	it("runs the tool the model calls, sends back its result, and gives the model's words", async () => {
		const { tool, inputs } = lookUp();
		const { client, sent } = agentClient(
			replies(
				async () => toolUse("lookUp", { word: "hi" }),
				message("Hi means hello."),
			),
		);

		const result = await run(client, tool);

		expect(result).toEqual({ ok: true, value: "Hi means hello." });
		expect(inputs).toEqual([{ word: "hi" }]);
		expect(sent).toHaveLength(2);
		expect(sent[0]).toMatchObject({
			system: [{ type: "text", text: "Be brief." }],
			messages: [
				{ role: "user", content: [{ type: "text", text: "Hi?" }] },
				{ role: "assistant", content: [{ type: "text", text: "Hello." }] },
				{
					role: "user",
					content: [{ type: "text", text: "What does hi mean?" }],
				},
			],
			tools: [
				{
					name: "lookUp",
					description: "Look a word up",
					input_schema: {
						type: "object",
						properties: { word: { type: "string" } },
						required: ["word"],
						additionalProperties: false,
					},
				},
			],
		});
		expect(JSON.stringify(sent[1]?.messages)).toContain(
			'"tool_use_id":"toolu_1"',
		);
		expect(JSON.stringify(sent[1]?.messages)).toContain("hello");
	});

	it("gives input that breaks the schema to the tool, which answers it, instead of failing the run", async () => {
		const { tool, inputs } = lookUp();
		const { client, sent } = agentClient(
			replies(
				async () => toolUse("lookUp", { word: 42 }),
				message("Sorry, I asked wrongly."),
			),
		);

		const result = await run(client, tool);

		expect(result).toEqual({ ok: true, value: "Sorry, I asked wrongly." });
		expect(inputs).toEqual([{ word: 42 }]);
		expect(JSON.stringify(sent[1]?.messages)).toContain("word must be text");
	});

	it("makes at most maxSteps model calls, and the last one may not call a tool", async () => {
		const { tool, inputs } = lookUp();
		const { client, sent } = agentClient(async (body) =>
			JSON.stringify(body.tool_choice ?? null).includes("none")
				? message("Done.")()
				: toolUse("lookUp", { word: "hi" }, `toolu_${Math.random()}`),
		);

		const result = await run(client, tool, 3);

		expect(result).toEqual({ ok: true, value: "Done." });
		expect(sent).toHaveLength(3);
		expect(inputs).toHaveLength(2);
		expect(sent[0]?.tool_choice).toEqual({ type: "auto" });
		expect(sent[2]?.tool_choice).toEqual({ type: "none" });
	});

	it("a model call with no answer within the timeout -> timeout", async () => {
		const { tool } = lookUp();
		let cancelled = false;
		const { client } = agentClient(
			(_, signal) =>
				new Promise<Response>((_, reject) => {
					signal?.addEventListener("abort", () => {
						cancelled = true;
						reject(signal.reason);
					});
				}),
			50,
		);

		const started = Date.now();
		const result = await run(client, tool);

		expect(result).toEqual({ ok: false, error: { kind: "timeout" } });
		expect(cancelled).toBe(true);
		expect(Date.now() - started).toBeLessThan(1000);
	});

	it("stops after maxSteps model calls even if the model calls a tool on the last one, and does not run that call", async () => {
		const { tool, inputs } = lookUp();
		const { client, sent } = agentClient(async () =>
			toolUse("lookUp", { word: "hi" }, `toolu_${Math.random()}`),
		);

		const result = await run(client, tool, 3);

		// The call on the last step, where tools are off, is not run.
		expect(sent).toHaveLength(3);
		expect(inputs).toHaveLength(2);
		expect(result).toEqual({
			ok: false,
			error: {
				kind: "invalid-output",
				detail: "the model called a tool when it had to answer",
			},
		});
	});

	it("tells the model when it calls a tool that does not exist, and goes on", async () => {
		const { tool, inputs } = lookUp();
		const { client, sent } = agentClient(
			replies(
				async () => toolUse("deleteAll", {}),
				message("Sorry, I cannot do that."),
			),
		);

		const result = await run(client, tool);

		expect(result).toEqual({ ok: true, value: "Sorry, I cannot do that." });
		expect(inputs).toEqual([]);
		expect(JSON.stringify(sent[1]?.messages)).toContain("deleteAll");
	});

	it("one model call longer than the timeout -> timeout, though the run is within its total", async () => {
		const { tool } = lookUp();
		// 70 ms: over the 50 ms timeout for a call, though five calls could take 250 ms.
		const { client } = agentClient(
			(_, signal) =>
				new Promise<Response>((resolve, reject) => {
					const timer = setTimeout(() => resolve(message("Late.")()), 70);
					signal?.addEventListener("abort", () => {
						clearTimeout(timer);
						reject(signal.reason);
					});
				}),
			50,
		);

		expect(await run(client, tool)).toEqual({
			ok: false,
			error: { kind: "timeout" },
		});
	});

	it("five calls, each within its timeout, give the answer though they take more than twice the timeout (D43)", async () => {
		const { tool, inputs } = lookUp();
		// Each call takes 40 ms, under the 50 ms timeout; five take 200 ms,
		// within the run's 5 x 50 ms.
		const slowly = (answer: () => Promise<Response>) => () =>
			new Promise<Response>((resolve) => {
				setTimeout(() => resolve(answer()), 40);
			});
		const call = (id: string) =>
			slowly(async () => toolUse("lookUp", { word: "hi" }, id));
		const { client } = agentClient(
			replies(
				call("toolu_1"),
				call("toolu_2"),
				call("toolu_3"),
				call("toolu_4"),
				slowly(message("Hi means hello.")),
			),
			50,
		);

		const result = await run(client, tool);

		expect(result).toEqual({ ok: true, value: "Hi means hello." });
		expect(inputs).toHaveLength(4);
	});

	it("a step whose tool takes longer than the timeout -> timeout, as the step's timeout counts its tools", async () => {
		// The model answers at once, but the tool takes 120 ms: over the
		// 50 ms timeout, which covers the model call and the tools it calls.
		const inputs: unknown[] = [];
		const slowTool: LlmTool = {
			name: "lookUp",
			description: "Look a word up",
			input: z.strictObject({ word: z.string() }),
			execute: (raw) =>
				new Promise((resolve) => {
					inputs.push(raw);
					setTimeout(() => resolve({ ok: true, meaning: "hello" }), 120);
				}),
		};
		const { client, sent } = agentClient(
			replies(
				async () => toolUse("lookUp", { word: "hi" }),
				message("Hi means hello."),
			),
			50,
		);

		const result = await run(client, slowTool, 2);

		expect(result).toEqual({ ok: false, error: { kind: "timeout" } });
		expect(inputs).toHaveLength(1);
		expect(sent).toHaveLength(1);
	});

	it.each([
		[429, "rate_limit_error", { kind: "rate-limit" }],
		[529, "overloaded_error", { kind: "provider-down" }],
		[401, "authentication_error", { kind: "rejected", status: 401 }],
	])("an HTTP %i -> its error", async (status, type, error) => {
		const { tool } = lookUp();
		const { client } = agentClient(apiError(status, type));

		expect(await run(client, tool)).toEqual({ ok: false, error });
	});
});

describe("toLlmError", () => {
	it("maps an AbortError like a timeout", () => {
		expect(toLlmError(new DOMException("aborted", "AbortError"))).toEqual({
			kind: "timeout",
		});
		expect(toLlmError(new DOMException("too slow", "TimeoutError"))).toEqual({
			kind: "timeout",
		});
	});

	it("maps values that are not errors to provider-down", () => {
		expect(toLlmError("boom")).toEqual({ kind: "provider-down" });
		expect(toLlmError(undefined)).toEqual({ kind: "provider-down" });
	});
});
