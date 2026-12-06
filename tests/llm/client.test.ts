import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import type {
	LlmClient,
	LlmError,
	LlmRequest,
	LlmResult,
} from "../../src/llm/client.js";

/** A client that answers every request with `raw`, parsed by the request's schema, or fails with `error`. */
function fakeClient(answer: { raw: unknown } | { error: LlmError }): LlmClient {
	return {
		async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
			if ("error" in answer) return { ok: false, error: answer.error };
			const parsed = req.schema.safeParse(answer.raw);
			return parsed.success
				? { ok: true, value: parsed.data }
				: {
						ok: false,
						error: { kind: "invalid-output", detail: parsed.error.message },
					};
		},
	};
}

const summarySchema = z.object({ text: z.string() });

/** A caller as the app writes them: use the value, or fall back. */
async function summary(client: LlmClient): Promise<string> {
	const result = await client.generate({
		schema: summarySchema,
		system: "Summarise the path.",
		prompt: "...",
	});
	return result.ok ? result.value.text : `fallback (${result.error.kind})`;
}

describe("LlmClient", () => {
	it("gives the caller the parsed value", async () => {
		const client = fakeClient({ raw: { text: "Learn Docker first." } });

		expect(await summary(client)).toBe("Learn Docker first.");
	});

	it("gives the caller an error to fall back on, instead of throwing", async () => {
		const client = fakeClient({ raw: { text: 42 } });

		expect(await summary(client)).toBe("fallback (invalid-output)");
		expect(await summary(fakeClient({ error: { kind: "disabled" } }))).toBe(
			"fallback (disabled)",
		);
	});
});

// Never called: these lines only have to compile. Each @ts-expect-error line
// fails `pnpm check` if TypeScript stops rejecting it.
async function typeChecks(client: LlmClient): Promise<void> {
	const result = await client.generate({
		schema: summarySchema,
		system: "",
		prompt: "",
	});

	// @ts-expect-error `value` exists only after checking `ok`.
	result.value;
	// @ts-expect-error `error` exists only after checking `ok`.
	result.error;

	if (result.ok) {
		expectTypeOf(result.value).toEqualTypeOf<{ text: string }>();
		// @ts-expect-error results cannot be changed.
		result.value = { text: "" };
	} else {
		expectTypeOf(result.error).toEqualTypeOf<LlmError>();
		// @ts-expect-error `detail` exists only on invalid-output.
		result.error.detail;
		// @ts-expect-error `status` exists only on rejected.
		result.error.status;
		if (result.error.kind === "invalid-output") {
			expectTypeOf(result.error.detail).toEqualTypeOf<string>();
		}
	}

	// The value's type is the schema's output, after any transform.
	const length = await client.generate({
		schema: z.string().transform((s) => s.length),
		system: "",
		prompt: "",
	});
	if (length.ok) expectTypeOf(length.value).toEqualTypeOf<number>();

	// @ts-expect-error a success has a value, not an error.
	const mixed: LlmResult<number> = { ok: true, error: { kind: "timeout" } };
	// @ts-expect-error a failure needs its error.
	const noError: LlmResult<number> = { ok: false };
	// @ts-expect-error invalid-output needs its detail.
	const noDetail: LlmError = { kind: "invalid-output" };
	// @ts-expect-error only the seven kinds exist.
	const unknownKind: LlmError = { kind: "network" };
	void [mixed, noError, noDetail, unknownKind];
}
void typeChecks;

/** Fails to compile if a kind is added to or removed from LlmError without updating this list. */
function describeError(error: LlmError): string {
	switch (error.kind) {
		case "timeout":
		case "rate-limit":
		case "provider-down":
		case "circuit-open":
		case "disabled":
			return error.kind;
		case "invalid-output":
			return `invalid-output: ${error.detail}`;
		case "rejected":
			return `rejected: HTTP ${error.status}`;
		default: {
			const unhandled: never = error;
			return unhandled;
		}
	}
}

describe("LlmError", () => {
	it("has exactly the seven kinds; invalid-output carries a detail, rejected a status", () => {
		expect(
			describeError({
				kind: "invalid-output",
				detail: "text: expected string",
			}),
		).toBe("invalid-output: text: expected string");
		expect(describeError({ kind: "circuit-open" })).toBe("circuit-open");
		expect(describeError({ kind: "rejected", status: 401 })).toBe(
			"rejected: HTTP 401",
		);
	});
});
