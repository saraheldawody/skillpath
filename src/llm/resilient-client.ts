import type {
	AgentRequest,
	LlmClient,
	LlmError,
	LlmRequest,
	LlmResult,
} from "./client.js";

// The safety layer around any LlmClient (D17): retries, one repair, a
// circuit breaker, a cap on calls an hour (D43) and one log line per call.

/** Waits before the first and the second retry. */
export const retryDelaysMs = [500, 1500] as const;
/** Each wait is up to 20% shorter or longer, so parallel retries don't line up. */
export const retryJitter = 0.2;
/** Outages in a row that open the circuit. */
export const failureThreshold = 3;
/** How long an open circuit answers circuit-open without calling the AI. */
export const circuitOpenMs = 60_000;
/** The window the cap on AI calls counts in (D43). */
export const budgetWindowMs = 60 * 60 * 1000;

/** The logger calls this client makes. Fastify's logger and pino fit. */
export type LlmLog = {
	info(fields: Record<string, unknown>, message: string): void;
	warn(fields: Record<string, unknown>, message: string): void;
};

/** Kinds that mean the provider is unreachable or overloaded: retried, and counted by the circuit. */
const outageKinds: ReadonlySet<LlmError["kind"]> = new Set([
	"timeout",
	"rate-limit",
	"provider-down",
]);

const isOutage = (error: LlmError) => outageKinds.has(error.kind);

/** An attempt runs as a normal call, or as the one trial call after the circuit's wait. */
type Admission = "closed" | "trial";

type CircuitState =
	| { readonly kind: "closed"; readonly failures: number }
	| { readonly kind: "open"; readonly until: number }
	| { readonly kind: "trial" };

function createCircuit(log: LlmLog) {
	let state: CircuitState = { kind: "closed", failures: 0 };

	const open = (message: string) => {
		state = { kind: "open", until: Date.now() + circuitOpenMs };
		log.warn({ openMs: circuitOpenMs }, message);
	};

	return {
		/** Whether an attempt may call the AI now; undefined when the circuit is open. */
		admit(): Admission | undefined {
			if (state.kind === "closed") return "closed";
			if (state.kind === "open" && Date.now() >= state.until) {
				state = { kind: "trial" };
				return "trial";
			}
			return undefined;
		},

		/** Counts an attempt's outcome: an outage, or any other answer, which resets the count. */
		record(admission: Admission, error: LlmError | undefined) {
			const outage = error !== undefined && isOutage(error);
			if (admission === "trial") {
				if (outage) {
					open("LLM circuit open again: the trial call failed");
				} else {
					state = { kind: "closed", failures: 0 };
					log.info({}, "LLM circuit closed: the trial call got an answer");
				}
				return;
			}
			// The circuit opened while this attempt ran: the trial call decides.
			if (state.kind !== "closed") return;
			if (!outage) {
				state = { kind: "closed", failures: 0 };
				return;
			}
			const failures = state.failures + 1;
			if (failures >= failureThreshold) {
				open(`LLM circuit open after ${failures} failures in a row`);
			} else {
				state = { kind: "closed", failures };
			}
		},

		isClosed: () => state.kind === "closed",
	};
}

/**
 * The AI calls of the last hour (D43): a call is made only while the hour's
 * calls stay within the cap. A call counts when it is made, failed or not.
 */
function createBudget(maxCalls: number) {
	/** When each call of the last hour was made, oldest first. */
	const made: number[] = [];

	const forgetOld = (now: number) => {
		for (;;) {
			const oldest = made[0];
			if (oldest === undefined || oldest > now - budgetWindowMs) return;
			made.shift();
		}
	};

	return {
		/** Whether `cost` more calls stay within the cap. */
		allows(cost: number): boolean {
			forgetOld(Date.now());
			return made.length + cost <= maxCalls;
		},
		spend(cost: number) {
			const now = Date.now();
			for (let i = 0; i < cost; i++) made.push(now);
		},
	};
}

const sleep = (ms: number) =>
	new Promise<void>((resolve) => setTimeout(resolve, ms));

const withJitter = (ms: number) =>
	Math.round(ms * (1 - retryJitter + 2 * retryJitter * Math.random()));

/** The request again, with a note on what was wrong. The model does not see its last answer. */
const withRepairNote = <T>(
	req: LlmRequest<T>,
	detail: string,
): LlmRequest<T> => ({
	...req,
	prompt: `${req.prompt}\n\nYour last answer did not match the schema: ${detail}. Reply again.`,
});

const circuitOpen = { ok: false, error: { kind: "circuit-open" } } as const;
const overBudget = { ok: false, error: { kind: "over-budget" } } as const;

/**
 * Wraps a client (D17). Outages (timeout, rate-limit, provider-down) are
 * retried twice, after about 0.5 s and 1.5 s. An invalid-output is repaired
 * once. After 3 outages in a row the circuit opens: for 60 s every call
 * answers circuit-open at once, then one trial call decides whether it closes.
 * Each call logs its feature, time, attempts and result, never the prompt.
 * An agent run is never retried or repaired, because its tools may already
 * have changed the path (D30); it does count for the circuit.
 * Past maxCallsPerHour calls in the last hour, a call answers over-budget
 * without calling the AI, so the feature uses its fallback (D43). Every
 * attempt counts, and an agent run counts as its step limit.
 * Use one instance for the whole app, so every feature shares the circuit
 * and the cap.
 */
export function createResilientClient(
	inner: LlmClient,
	{
		log,
		maxCallsPerHour,
	}: { readonly log: LlmLog; readonly maxCallsPerHour: number },
): LlmClient {
	const circuit = createCircuit(log);
	const budget = createBudget(maxCallsPerHour);

	async function run<T>(
		req: LlmRequest<T>,
	): Promise<{ result: LlmResult<T>; attempts: number }> {
		let request = req;
		let attempts = 0;
		let retries = 0;
		let repaired = false;
		for (;;) {
			// The cap first: a trial call the circuit admits must then be made.
			if (!budget.allows(1)) return { result: overBudget, attempts };
			const admission = circuit.admit();
			if (admission === undefined) return { result: circuitOpen, attempts };

			budget.spend(1);
			attempts++;
			const result = await inner.generate(request);
			circuit.record(admission, result.ok ? undefined : result.error);
			if (result.ok) return { result, attempts };

			const { error } = result;
			if (error.kind === "invalid-output" && !repaired) {
				repaired = true;
				request = withRepairNote(req, error.detail);
				continue;
			}
			const delay = retryDelaysMs[retries];
			if (isOutage(error) && delay !== undefined && circuit.isClosed()) {
				retries++;
				await sleep(withJitter(delay));
				continue;
			}
			return { result, attempts };
		}
	}

	/** One log line per call: its feature, time, attempts and result. */
	function logCall(
		feature: string,
		started: number,
		attempts: number,
		result: LlmResult<unknown>,
	) {
		const call = { feature, ms: Date.now() - started, attempts };
		if (result.ok) {
			log.info({ ...call, result: "ok" }, "LLM call");
		} else {
			// Every error field is safe to log: details never hold the model's text.
			const { kind, ...details } = result.error;
			log.warn({ ...call, result: kind, ...details }, "LLM call failed");
		}
	}

	return {
		async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
			const started = Date.now();
			const { result, attempts } = await run(req);
			logCall(req.feature, started, attempts, result);
			return result;
		},

		async runAgent(req: AgentRequest): Promise<LlmResult<string>> {
			const started = Date.now();
			if (!budget.allows(req.maxSteps)) {
				logCall(req.feature, started, 0, overBudget);
				return overBudget;
			}
			const admission = circuit.admit();
			if (admission === undefined) {
				logCall(req.feature, started, 0, circuitOpen);
				return circuitOpen;
			}
			budget.spend(req.maxSteps);
			const result = await inner.runAgent(req);
			circuit.record(admission, result.ok ? undefined : result.error);
			logCall(req.feature, started, 1, result);
			return result;
		},
	};
}
