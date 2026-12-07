import type {
	AgentRequest,
	ChatTurn,
	LlmClient,
	LlmError,
	LlmRequest,
	LlmResult,
} from "./client.js";

// A client for tests: it never calls a model, it replays the replies it is given.

/** A tool call the scripted model makes. */
export type ScriptedCall = { readonly tool: string; readonly input: unknown };

/**
 * A scripted agent run: the model calls these tools, one per step, then
 * answers with `reply` or fails with `error`. Calls past the step limit are
 * not made, as the real client would not let the model make them.
 */
export type AgentScript = { readonly calls?: readonly ScriptedCall[] } & (
	| { readonly reply: string; readonly error?: never }
	| { readonly error: LlmError; readonly reply?: never }
);

/**
 * A raw answer, parsed with the request's schema like a model's answer; an
 * error; or a scripted agent run. Only `generate` takes an answer and only
 * `runAgent` a script; given the other, each answers invalid-output.
 */
export type FakeReply =
	| { readonly answer: unknown; readonly error?: never; readonly agent?: never }
	| {
			readonly error: LlmError;
			readonly answer?: never;
			readonly agent?: never;
	  }
	| {
			readonly agent: AgentScript;
			readonly answer?: never;
			readonly error?: never;
	  };

/** What a request asked for, as the fake recorded it. */
export type FakeRequest = Pick<
	LlmRequest<unknown>,
	"feature" | "system" | "prompt"
>;

/** What an agent run was given, as the fake recorded it. */
export type FakeAgentRequest = {
	readonly feature: string;
	readonly system: string;
	readonly messages: readonly ChatTurn[];
	readonly tools: readonly string[];
	readonly maxSteps: number;
};

/** What a scripted tool call got back. */
export type FakeToolCall = ScriptedCall & { readonly output: unknown };

export type FakeClient = LlmClient & {
	/** Every generate request so far, in order. */
	readonly requests: readonly FakeRequest[];
	/** Every agent run so far, in order. */
	readonly agentRequests: readonly FakeAgentRequest[];
	/** Every tool call the scripted runs made, with what the tool gave back. */
	readonly toolCalls: readonly FakeToolCall[];
};

const mismatch = {
	ok: false,
	error: {
		kind: "invalid-output",
		detail: "the answer did not match the schema",
	},
} as const;

/**
 * A client that gives these replies in order, to generate and runAgent
 * calls alike. The last one repeats when they run out, so a single reply
 * answers every call, and [error, error, answer] fails twice and then
 * succeeds. A run takes its reply before it calls tools, so a tool that asks
 * the AI gets the next one.
 */
export function createFakeClient(
	first: FakeReply,
	...rest: FakeReply[]
): FakeClient {
	const replies = [first, ...rest];
	const requests: FakeRequest[] = [];
	const agentRequests: FakeAgentRequest[] = [];
	const toolCalls: FakeToolCall[] = [];
	let calls = 0;
	const nextReply = () =>
		replies[Math.min(calls++, replies.length - 1)] ?? first;

	return {
		requests,
		agentRequests,
		toolCalls,
		async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
			const reply = nextReply();
			requests.push({
				feature: req.feature,
				system: req.system,
				prompt: req.prompt,
			});
			if (reply.error !== undefined) return { ok: false, error: reply.error };
			if (reply.agent !== undefined) return mismatch;
			const parsed = req.schema.safeParse(reply.answer);
			return parsed.success ? { ok: true, value: parsed.data } : mismatch;
		},
		async runAgent(req: AgentRequest): Promise<LlmResult<string>> {
			const reply = nextReply();
			agentRequests.push({
				feature: req.feature,
				system: req.system,
				messages: req.messages,
				tools: req.tools.map((t) => t.name),
				maxSteps: req.maxSteps,
			});
			if (reply.error !== undefined) return { ok: false, error: reply.error };
			if (reply.agent === undefined) return mismatch;
			// The last step may not call a tool.
			const allowed = (reply.agent.calls ?? []).slice(0, req.maxSteps - 1);
			for (const call of allowed) {
				const found = req.tools.find((t) => t.name === call.tool);
				const output =
					found === undefined
						? { error: `no tool ${call.tool}` }
						: await found.execute(call.input);
				toolCalls.push({ ...call, output });
			}
			return reply.agent.error !== undefined
				? { ok: false, error: reply.agent.error }
				: { ok: true, value: reply.agent.reply };
		},
	};
}
