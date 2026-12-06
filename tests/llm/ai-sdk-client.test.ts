import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { secret } from "../../src/config.js";
import {
	anthropicModel,
	createAiSdkClient,
	toLlmError,
} from "../../src/llm/ai-sdk-client.js";
import type { LlmClient } from "../../src/llm/client.js";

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
