import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { LlmClient, LlmTool } from "../../src/llm/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";

const schema = z.object({ text: z.string() });
const ask = (client: LlmClient, prompt = "Say hi.") =>
	client.generate({ feature: "test", schema, system: "Be brief.", prompt });

describe("createFakeClient", () => {
	it("gives its answer, parsed by the request's schema", async () => {
		const client = createFakeClient({ answer: { text: "Hi!" } });

		expect(await ask(client)).toEqual({ ok: true, value: { text: "Hi!" } });
	});

	it("gives the schema's output, after any transform", async () => {
		const client = createFakeClient({ answer: "four" });

		const result = await client.generate({
			schema: z.string().transform((s) => s.length),
			feature: "test",
			system: "",
			prompt: "",
		});

		expect(result).toEqual({ ok: true, value: 4 });
	});

	it("an answer the schema rejects -> invalid-output, like the real client", async () => {
		const client = createFakeClient({ answer: { text: 42 } });

		expect(await ask(client)).toEqual({
			ok: false,
			error: {
				kind: "invalid-output",
				detail: "the answer did not match the schema",
			},
		});
	});

	it("gives its error", async () => {
		const client = createFakeClient({ error: { kind: "rate-limit" } });

		expect(await ask(client)).toEqual({
			ok: false,
			error: { kind: "rate-limit" },
		});
	});

	it("gives its replies in order, then repeats the last one", async () => {
		const client = createFakeClient(
			{ error: { kind: "timeout" } },
			{ error: { kind: "provider-down" } },
			{ answer: { text: "Hi!" } },
		);

		const results = [];
		for (let i = 0; i < 5; i++) results.push(await ask(client));

		expect(results).toEqual([
			{ ok: false, error: { kind: "timeout" } },
			{ ok: false, error: { kind: "provider-down" } },
			{ ok: true, value: { text: "Hi!" } },
			{ ok: true, value: { text: "Hi!" } },
			{ ok: true, value: { text: "Hi!" } },
		]);
	});

	it("records every request in order, failed ones too", async () => {
		const client = createFakeClient(
			{ error: { kind: "timeout" } },
			{ answer: { text: "Hi!" } },
		);

		await ask(client, "first");
		await ask(client, "second");

		expect(client.requests).toEqual([
			{ feature: "test", system: "Be brief.", prompt: "first" },
			{ feature: "test", system: "Be brief.", prompt: "second" },
		]);
	});

	it("keeps each client's replies and requests apart", async () => {
		const a = createFakeClient(
			{ error: { kind: "timeout" } },
			{ answer: { text: "a" } },
		);
		const b = createFakeClient({ answer: { text: "b" } });

		await ask(a);

		expect(await ask(b)).toEqual({ ok: true, value: { text: "b" } });
		expect(a.requests).toHaveLength(1);
		expect(b.requests).toHaveLength(1);
	});
});

// Never called: these lines only have to compile. Each @ts-expect-error line
// fails `pnpm check` if TypeScript stops rejecting it.
function typeChecks(): void {
	// @ts-expect-error a fake needs at least one reply.
	createFakeClient();
	// @ts-expect-error a reply is an answer or an error, never both.
	createFakeClient({ answer: {}, error: { kind: "timeout" } });
	// @ts-expect-error the error must be an LlmError.
	createFakeClient({ error: { kind: "network" } });

	const client = createFakeClient({ answer: {} });
	// @ts-expect-error only the fake adds requests.
	client.requests.push({ feature: "", system: "", prompt: "" });
}
void typeChecks;

describe("createFakeClient agent runs (D30)", () => {
	/** A tool that records its input and answers with it. */
	function echo() {
		const inputs: unknown[] = [];
		const tool: LlmTool = {
			name: "echo",
			description: "Says the input back",
			input: z.object({ word: z.string() }),
			execute: async (input) => {
				inputs.push(input);
				return { ok: true, said: input };
			},
		};
		return { tool, inputs };
	}
	const runWith = (fake: LlmClient, tool: LlmTool, maxSteps = 5) =>
		fake.runAgent({
			feature: "test",
			system: "Be brief.",
			messages: [{ role: "user", text: "Hi?" }],
			tools: [tool],
			maxSteps,
		});

	it("makes the script's tool calls in order, then gives its reply", async () => {
		const { tool, inputs } = echo();
		const fake = createFakeClient({
			agent: {
				calls: [
					{ tool: "echo", input: { word: "a" } },
					{ tool: "echo", input: { word: "b" } },
				],
				reply: "Done.",
			},
		});

		expect(await runWith(fake, tool)).toEqual({ ok: true, value: "Done." });
		expect(inputs).toEqual([{ word: "a" }, { word: "b" }]);
		expect(fake.toolCalls).toEqual([
			{
				tool: "echo",
				input: { word: "a" },
				output: { ok: true, said: { word: "a" } },
			},
			{
				tool: "echo",
				input: { word: "b" },
				output: { ok: true, said: { word: "b" } },
			},
		]);
		expect(fake.agentRequests).toEqual([
			{
				feature: "test",
				system: "Be brief.",
				messages: [{ role: "user", text: "Hi?" }],
				tools: ["echo"],
				maxSteps: 5,
			},
		]);
	});

	it("makes no more calls than the step limit allows, as the real client", async () => {
		const { tool, inputs } = echo();
		const calls = Array.from({ length: 6 }, () => ({
			tool: "echo",
			input: { word: "a" },
		}));
		const fake = createFakeClient({ agent: { calls, reply: "Done." } });

		await runWith(fake, tool, 3);

		expect(inputs).toHaveLength(2);
	});

	it("fails after its calls when the script ends in an error", async () => {
		const { tool, inputs } = echo();
		const fake = createFakeClient({
			agent: {
				calls: [{ tool: "echo", input: { word: "a" } }],
				error: { kind: "timeout" },
			},
		});

		expect(await runWith(fake, tool)).toEqual({
			ok: false,
			error: { kind: "timeout" },
		});
		expect(inputs).toHaveLength(1);
	});

	it("answers invalid-output when a run gets an answer, or a call gets a script", async () => {
		const { tool } = echo();
		const fake = createFakeClient(
			{ answer: { text: "Hi" } },
			{ agent: { reply: "Hi" } },
		);
		const schema = z.object({ text: z.string() });

		const run = await runWith(fake, tool);
		const call = await fake.generate({
			feature: "f",
			schema,
			system: "s",
			prompt: "p",
		});

		for (const result of [run, call]) {
			expect(result).toMatchObject({
				ok: false,
				error: { kind: "invalid-output" },
			});
		}
	});

	it("gives a run's error, and shares the reply order with generate calls", async () => {
		const { tool } = echo();
		const fake = createFakeClient(
			{ error: { kind: "disabled" } },
			{ agent: { reply: "Hi" } },
		);

		expect(await runWith(fake, tool)).toEqual({
			ok: false,
			error: { kind: "disabled" },
		});
		expect(await runWith(fake, tool)).toEqual({ ok: true, value: "Hi" });
	});
});
