import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type LlmFault, llmFaults } from "../../src/config.js";
import type { LlmError } from "../../src/llm/client.js";
import { faultClient } from "../../src/llm/fault.js";

const expected: [LlmFault, LlmError][] = [
	["timeout", { kind: "timeout" }],
	[
		"malformed",
		{
			kind: "invalid-output",
			detail: "the answer did not match the schema (LLM_FAULT=malformed)",
		},
	],
	["down", { kind: "provider-down" }],
	["rate-limit", { kind: "rate-limit" }],
];

describe("faultClient (D15)", () => {
	it("covers every LLM_FAULT value", () => {
		expect(expected.map(([fault]) => fault)).toEqual([...llmFaults]);
	});

	it.each(expected)(
		"LLM_FAULT=%s -> %o, on every call",
		async (fault, error) => {
			const client = faultClient(fault);
			const request = {
				schema: z.object({ text: z.string() }),
				feature: "test",
				system: "",
				prompt: "",
			};

			expect(await client.generate(request)).toEqual({ ok: false, error });
			expect(await client.generate(request)).toEqual({ ok: false, error });
		},
	);
});
