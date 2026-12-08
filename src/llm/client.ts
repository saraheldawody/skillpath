import type { z } from "zod";

// The app's own small AI interface. Every AI feature talks to an LlmClient and
// gets back a result, never an exception, so each caller has to handle failure
// and use its non-LLM fallback.

/** Why an LLM call gave no usable value. */
export type LlmError =
	| { readonly kind: "timeout" }
	| { readonly kind: "rate-limit" }
	| { readonly kind: "provider-down" }
	/** The model answered, but the answer did not match the schema. */
	| { readonly kind: "invalid-output"; readonly detail: string }
	/** Calls are paused for a while after too many failures in a row. */
	| { readonly kind: "circuit-open" }
	/** The cap on AI calls in an hour is reached (D43); calls resume as the hour moves on. */
	| { readonly kind: "over-budget" }
	/** AI is off: no API key is set (D12). */
	| { readonly kind: "disabled" }
	/**
	 * The provider refused the request (HTTP 4xx other than 429): a bad key, a
	 * bad request or an unknown model. Retrying cannot help (D14).
	 */
	| { readonly kind: "rejected"; readonly status: number };

/** A value, or the reason there is none. TypeScript allows `value` only after checking `ok`. */
export type LlmResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: LlmError };

export type LlmRequest<T> = {
	/** The feature making the call, such as "path-summary". The resilient client logs it. */
	readonly feature: string;
	/** Every answer is parsed with this schema; a mismatch is an invalid-output error. */
	readonly schema: z.ZodType<T>;
	readonly system: string;
	readonly prompt: string;
};

/** A turn of a chat with the agent. Only the words: tool calls are not kept. */
export type ChatTurn = {
	readonly role: "user" | "assistant";
	readonly text: string;
};

/**
 * A tool the model may call during an agent run (D30). `execute` gets the
 * model's input as it is and checks it itself, so bad input is answered,
 * not thrown.
 */
export type LlmTool = {
	readonly name: string;
	readonly description: string;
	/** Sent to the model as the tool's JSON Schema. */
	readonly input: z.ZodType;
	readonly execute: (input: unknown) => Promise<unknown>;
};

export type AgentRequest = {
	/** The feature making the call, as in LlmRequest. */
	readonly feature: string;
	readonly system: string;
	/** The chat so far, ending with the user's new message. */
	readonly messages: readonly ChatTurn[];
	readonly tools: readonly LlmTool[];
	/** Model calls at most. The last one cannot call a tool, so the run ends in words. */
	readonly maxSteps: number;
};

export interface LlmClient {
	/** Never rejects: every failure comes back as `{ ok: false, error }`. */
	generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>>;
	/**
	 * Lets the model call tools until it answers in words, then gives that
	 * answer (D30). Tools run as the model calls them, so a run that fails
	 * may already have called some. Never rejects.
	 */
	runAgent(req: AgentRequest): Promise<LlmResult<string>>;
}
