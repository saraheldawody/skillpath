import { secret } from "../../src/config.js";
import {
	anthropicModel,
	createAiSdkClient,
} from "../../src/llm/ai-sdk-client.js";

/** The part of a Messages API request these tests read. */
type SentRequest = { output_config: { format: { schema: unknown } } };

/**
 * A real AI SDK client whose fetch answers like the Messages API, with
 * `answer` as the JSON text. Only fetch is fake, so tests see the request
 * the provider really builds. `sent` collects the request bodies.
 */
export function clientWithFakeAnthropic(answer: unknown) {
	const sent: SentRequest[] = [];
	const fetch: typeof globalThis.fetch = async (_, init) => {
		sent.push(JSON.parse(String(init?.body)));
		return Response.json({
			id: "msg_test",
			type: "message",
			role: "assistant",
			model: "claude-opus-5-5",
			content: [{ type: "text", text: JSON.stringify(answer) }],
			stop_reason: "end_turn",
			stop_sequence: null,
			usage: { input_tokens: 10, output_tokens: 5 },
		});
	};
	const llm = createAiSdkClient(
		anthropicModel("claude-opus-5-5", secret("test-key-not-real"), { fetch }),
		{ timeoutMs: 2000 },
	);
	return { llm, sent };
}

/** Keywords Claude's structured outputs reject: number, string and array limits. */
export const unsupportedSchemaKeywords = [
	"minimum",
	"maximum",
	"minLength",
	"maxLength",
	"minItems",
	"maxItems",
] as const;
