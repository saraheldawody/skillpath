import type { LlmFault } from "../config.js";
import type { LlmClient, LlmError } from "./client.js";

/** The error each LLM_FAULT value stands for. */
export const faultErrors = {
	timeout: { kind: "timeout" },
	malformed: {
		kind: "invalid-output",
		detail: "the answer did not match the schema (LLM_FAULT=malformed)",
	},
	down: { kind: "provider-down" },
	"rate-limit": { kind: "rate-limit" },
} as const satisfies Record<LlmFault, LlmError>;

/**
 * Stands in for the real client when LLM_FAULT is set: every call fails at
 * once with the fault's error, without calling the model (D15).
 */
export function faultClient(fault: LlmFault): LlmClient {
	const error: LlmError = faultErrors[fault];
	return {
		async generate() {
			return { ok: false, error };
		},
		async runAgent() {
			return { ok: false, error };
		},
	};
}
