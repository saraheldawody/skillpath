import type { LlmClient, LlmError, LlmRequest, LlmResult } from "./client.js";

// A client for tests: it never calls a model, it replays the replies it is given.

/** A raw answer, parsed with the request's schema like a model's answer, or an error. Never both. */
export type FakeReply =
	| { readonly answer: unknown; readonly error?: never }
	| { readonly error: LlmError; readonly answer?: never };

/** What a request asked for, as the fake recorded it. */
export type FakeRequest = Pick<
	LlmRequest<unknown>,
	"feature" | "system" | "prompt"
>;

export type FakeClient = LlmClient & {
	/** Every request so far, in order. */
	readonly requests: readonly FakeRequest[];
};

/**
 * A client that gives these replies in order. The last one repeats when they
 * run out, so a single reply answers every call, and [error, error, answer]
 * fails twice and then succeeds.
 */
export function createFakeClient(
	first: FakeReply,
	...rest: FakeReply[]
): FakeClient {
	const replies = [first, ...rest];
	const requests: FakeRequest[] = [];
	return {
		requests,
		async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
			const reply =
				replies[Math.min(requests.length, replies.length - 1)] ?? first;
			requests.push({
				feature: req.feature,
				system: req.system,
				prompt: req.prompt,
			});
			if ("error" in reply) return { ok: false, error: reply.error };
			const parsed = req.schema.safeParse(reply.answer);
			return parsed.success
				? { ok: true, value: parsed.data }
				: {
						ok: false,
						error: {
							kind: "invalid-output",
							detail: "the answer did not match the schema",
						},
					};
		},
	};
}
