import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadConfig } from "../../src/config.js";
import type { LlmClient } from "../../src/llm/client.js";
import {
	createLlmClient,
	disabledClient,
} from "../../src/llm/create-client.js";

// The real provider runs here, but fetch is fake: no network, no cost.

const testKey = "test-key-not-real";

type Sent = { url: string; headers: Headers; body: Record<string, unknown> };

/** A fetch that records each request and answers with this text, or never answers. */
function fakeFetch(text: string | undefined) {
	const sent: Sent[] = [];
	const fetch: typeof globalThis.fetch = async (input, init) => {
		sent.push({
			url: String(input),
			headers: new Headers(init?.headers),
			body: JSON.parse(String(init?.body)),
		});
		if (text === undefined) {
			return new Promise((_, reject) => {
				init?.signal?.addEventListener("abort", () =>
					reject(init.signal?.reason),
				);
			});
		}
		return Response.json({
			id: "msg_test",
			type: "message",
			role: "assistant",
			model: "claude-opus-5-5",
			content: [{ type: "text", text }],
			stop_reason: "end_turn",
			stop_sequence: null,
			usage: { input_tokens: 10, output_tokens: 5 },
		});
	};
	return { fetch, sent };
}

const ask = (client: LlmClient) =>
	client.generate({
		schema: z.object({ text: z.string() }),
		feature: "test",
		system: "Be brief.",
		prompt: "Say hi.",
	});

const askAgent = (client: LlmClient) =>
	client.runAgent({
		feature: "test",
		system: "Be brief.",
		messages: [{ role: "user", text: "Hi?" }],
		tools: [],
		maxSteps: 5,
	});

describe("createLlmClient", () => {
	it("is AI off without a key, even with LLM_FAULT set (D12)", async () => {
		const { fetch, sent } = fakeFetch('{"text":"Hi!"}');

		for (const env of [{}, { LLM_FAULT: "down" }]) {
			const client = createLlmClient(loadConfig(env).llm, { fetch });

			expect(client).toBe(disabledClient);
			for (const result of [await ask(client), await askAgent(client)]) {
				expect(result).toEqual({ ok: false, error: { kind: "disabled" } });
			}
		}
		expect(sent).toEqual([]);
	});

	it("with a key and LLM_FAULT, fails that way without calling the model (D15)", async () => {
		const { fetch, sent } = fakeFetch('{"text":"Hi!"}');
		const config = loadConfig({
			ANTHROPIC_API_KEY: testKey,
			LLM_FAULT: "rate-limit",
		});

		const client = createLlmClient(config.llm, { fetch });

		for (const result of [await ask(client), await askAgent(client)]) {
			expect(result).toEqual({ ok: false, error: { kind: "rate-limit" } });
		}
		expect(sent).toEqual([]);
	});

	it("with a key, calls the model from the settings with that key", async () => {
		const { fetch, sent } = fakeFetch('{"text":"Hi!"}');
		const config = loadConfig({
			ANTHROPIC_API_KEY: testKey,
			LLM_MODEL: "claude-sonnet-5-5",
		});

		const result = await ask(createLlmClient(config.llm, { fetch }));

		expect(result).toEqual({ ok: true, value: { text: "Hi!" } });
		expect(sent).toHaveLength(1);
		expect(sent[0]?.url).toBe("https://api.anthropic.com/v1/messages");
		expect(sent[0]?.headers.get("x-api-key")).toBe(testKey);
		expect(sent[0]?.body).toMatchObject({ model: "claude-sonnet-5-5" });
	});

	it("with a key, uses the settings' timeout", async () => {
		const { fetch } = fakeFetch(undefined);
		const config = loadConfig({
			ANTHROPIC_API_KEY: testKey,
			LLM_TIMEOUT_MS: "50",
		});

		const started = Date.now();
		const result = await ask(createLlmClient(config.llm, { fetch }));

		expect(result).toEqual({ ok: false, error: { kind: "timeout" } });
		expect(Date.now() - started).toBeLessThan(1000);
	});
});
