import { createAnthropic } from "@ai-sdk/anthropic";
import {
	APICallError,
	generateText,
	isStepCount,
	JSONParseError,
	jsonSchema,
	type LanguageModel,
	NoObjectGeneratedError,
	NoOutputGeneratedError,
	Output,
	ToolChoiceViolationError,
	type ToolSet,
	TypeValidationError,
	tool,
} from "ai";
import { z } from "zod";
import type { LlmConfig, Secret } from "../config.js";
import type {
	AgentRequest,
	LlmClient,
	LlmError,
	LlmRequest,
	LlmResult,
	LlmTool,
} from "./client.js";

/** The Claude model named in the settings, called with the settings' key. `fetch` is for tests. */
export function anthropicModel(
	model: LlmConfig["model"],
	apiKey: Secret,
	options: { fetch?: typeof fetch } = {},
): LanguageModel {
	return createAnthropic({ apiKey: apiKey.reveal(), ...options })(model);
}

/** An agent run may take this many model calls' timeouts in all (D30). */
export const agentTimeoutSteps = 2;

/**
 * Our tools as AI SDK tools. The model sees each input's JSON Schema, but the
 * SDK does not check it: generateText would throw on bad input, and our
 * tools answer it instead, so the model can try again (D29).
 */
function toSdkTools(tools: readonly LlmTool[]): ToolSet {
	return Object.fromEntries(
		tools.map((t) => [
			t.name,
			tool({
				description: t.description,
				inputSchema: jsonSchema(z.toJSONSchema(t.input, { io: "input" })),
				execute: (input: unknown) => t.execute(input),
			}),
		]),
	);
}

/**
 * An LlmClient on the Vercel AI SDK, using generateText with an object output
 * (D13), or with tools for an agent run (D30). Each call has its own timeout.
 * The SDK never retries: our own retry layer decides that. The schema should
 * describe an object.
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

		/**
		 * Up to maxSteps model calls; the last may not call a tool, so the run
		 * ends in words. Each call gets the settings' timeout, the whole run
		 * twice that.
		 */
		async runAgent({
			system,
			messages,
			tools,
			maxSteps,
		}: AgentRequest): Promise<LlmResult<string>> {
			try {
				const { text } = await generateText({
					model,
					instructions: system,
					messages: messages.map((m) => ({ role: m.role, content: m.text })),
					tools: toSdkTools(tools),
					stopWhen: isStepCount(maxSteps),
					prepareStep: ({ stepNumber }) =>
						stepNumber >= maxSteps - 1 ? { toolChoice: "none" } : {},
					maxRetries: 0,
					timeout: { stepMs: config.timeoutMs },
					abortSignal: AbortSignal.timeout(
						config.timeoutMs * agentTimeoutSteps,
					),
				});
				return { ok: true, value: text };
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
	// An agent run's model called a tool on the last step (D30): its mistake, not an outage.
	if (ToolChoiceViolationError.isInstance(error)) {
		return {
			kind: "invalid-output",
			detail: "the model called a tool when it had to answer",
		};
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
