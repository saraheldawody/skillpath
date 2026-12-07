import type { LlmConfig } from "../config.js";
import { anthropicModel, createAiSdkClient } from "./ai-sdk-client.js";
import type { LlmClient } from "./client.js";
import { faultClient } from "./fault.js";

/** The client when AI is off (D12): every call answers `disabled`. */
export const disabledClient: LlmClient = {
	async generate() {
		return { ok: false, error: { kind: "disabled" } };
	},
	async runAgent() {
		return { ok: false, error: { kind: "disabled" } };
	},
};

/**
 * The client the app uses: AI off without a key; with a key, the real client,
 * or a client that fails on purpose when LLM_FAULT is set (D15). `fetch` is for tests.
 */
export function createLlmClient(
	config: LlmConfig,
	options: { fetch?: typeof fetch } = {},
): LlmClient {
	if (config.apiKey === undefined) return disabledClient;
	if (config.fault !== undefined) return faultClient(config.fault);
	return createAiSdkClient(
		anthropicModel(config.model, config.apiKey, options),
		config,
	);
}
