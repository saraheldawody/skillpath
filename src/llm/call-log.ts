import { maxAiCalls } from "../domain/ai-meta.js";
import type {
	AgentRequest,
	LlmClient,
	LlmError,
	LlmRequest,
	LlmResult,
} from "./client.js";

// The AI call log (D39): the app's last AI calls, each with its feature, when
// it started, how long it took and whether the AI answered. It is kept in
// memory, so a restart empties it. No prompt or answer is kept, as both hold
// profile data.

/**
 * One call: "ok" when the AI's answer passed the schema, else "fallback"
 * with the error's kind. A feature may still refuse an ok answer and use
 * its fallback; the log cannot see that.
 */
export type AiCall = Readonly<{
	feature: string;
	/** When the call started, as an ISO time. */
	at: string;
	/** How long it took, retries included, in whole ms. */
	ms: number;
	outcome: "ok" | "fallback";
	/** The error's kind for a fallback, such as "timeout"; null when ok. */
	reason: LlmError["kind"] | null;
}>;

export type CallLog = {
	/** The calls, newest first. */
	list(): readonly AiCall[];
	add(call: AiCall): void;
};

/** An empty log that keeps the newest `max` calls. */
export function createCallLog(max: number = maxAiCalls): CallLog {
	let calls: readonly AiCall[] = [];
	return {
		list: () => calls,
		add(call) {
			calls = [call, ...calls].slice(0, max);
		},
	};
}

/**
 * The client with each call added to the log; answers pass through as they
 * are. Put around the resilient client, one feature call is one entry.
 * `now` gives the time in ms, for tests.
 */
export function recordCalls(
	llm: LlmClient,
	log: CallLog,
	now: () => number = Date.now,
): LlmClient {
	async function timed<T>(
		feature: string,
		call: () => Promise<LlmResult<T>>,
	): Promise<LlmResult<T>> {
		const start = now();
		const result = await call();
		log.add({
			feature,
			at: new Date(start).toISOString(),
			ms: Math.round(now() - start),
			outcome: result.ok ? "ok" : "fallback",
			reason: result.ok ? null : result.error.kind,
		});
		return result;
	}
	return {
		generate: <T>(req: LlmRequest<T>) =>
			timed(req.feature, () => llm.generate(req)),
		runAgent: (req: AgentRequest) =>
			timed(req.feature, () => llm.runAgent(req)),
	};
}
