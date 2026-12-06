import { createAnthropic } from "@ai-sdk/anthropic";
import {
	APICallError,
	generateText,
	JSONParseError,
	type LanguageModel,
	NoObjectGeneratedError,
	NoOutputGeneratedError,
	Output,
	TypeValidationError,
} from "ai";
import type { LlmConfig, Secret } from "../config.js";
import type { LlmClient, LlmError, LlmRequest, LlmResult } from "./client.js";

/** The Claude model named in the settings, called with the settings' key. `fetch` is for tests. */
export function anthropicModel(
	model: LlmConfig["model"],
	apiKey: Secret,
	options: { fetch?: typeof fetch } = {},
): LanguageModel {
	return createAnthropic({ apiKey: apiKey.reveal(), ...options })(model);
}

/**
 * An LlmClient on the Vercel AI SDK, using generateText with an object output
 * (D13). Each call has its own timeout. The SDK never retries: our own retry
 * layer decides that. The schema should describe an object.
 */
export function createAiSdkClient(
	model: LanguageModel,
	config: Pick<LlmConfig, "timeoutMs">,
): LlmClient {
	return {
		async generate<T>({
			schema,
			system,
			prompt,
		}: LlmRequest<T>): Promise<LlmResult<T>> {
			try {
				const { output } = await generateText({
					model,
					instructions: system,
					prompt,
					output: Output.object({ schema }),
					maxRetries: 0,
					abortSignal: AbortSignal.timeout(config.timeoutMs),
				});
				return { ok: true, value: output };
			} catch (error) {
				return { ok: false, error: toLlmError(error) };
			}
		},
	};
}

/**
 * Maps what the AI SDK throws to an LlmError (D14). Anything it does not
 * recognise counts as provider-down, so a call never throws.
 */
export function toLlmError(error: unknown): LlmError {
	if (isAbort(error)) return { kind: "timeout" };
	if (APICallError.isInstance(error)) {
		const status = error.statusCode;
		if (status === 429) return { kind: "rate-limit" };
		if (status !== undefined && status >= 400 && status < 500) {
			return { kind: "rejected", status };
		}
		// 5xx (529 means overloaded), or no response at all: a network error.
		return { kind: "provider-down" };
	}
	if (NoObjectGeneratedError.isInstance(error)) {
		return { kind: "invalid-output", detail: whyNoObject(error) };
	}
	if (NoOutputGeneratedError.isInstance(error)) {
		return { kind: "invalid-output", detail: "the model returned no answer" };
	}
	return { kind: "provider-down" };
}

/** AbortSignal.timeout rejects with a TimeoutError; a plain abort gives an AbortError. */
function isAbort(error: unknown): boolean {
	return (
		error instanceof Error &&
		(error.name === "TimeoutError" || error.name === "AbortError")
	);
}

/** A short reason, without the model's text, which may contain user data. */
function whyNoObject(error: NoObjectGeneratedError): string {
	if (error.finishReason === "content-filter") {
		return "the model refused to answer";
	}
	if (error.finishReason === "length") {
		return "the answer was cut off at the token limit";
	}
	if (JSONParseError.isInstance(error.cause)) {
		return "the answer was not valid JSON";
	}
	if (TypeValidationError.isInstance(error.cause)) {
		return "the answer did not match the schema";
	}
	return "the model returned no usable answer";
}
