import { describe, expect, it } from "vitest";
import { aiMetaSchema, aiSources } from "../../src/domain/ai-meta.js";

describe("aiMetaSchema (D23)", () => {
	it.each([
		{ source: "ai" },
		{ source: "fallback", note: "AI tips not available right now" },
	])("accepts %o", (meta) => {
		expect(aiMetaSchema.parse(meta)).toEqual(meta);
	});

	it.each([
		{ label: "an AI answer with a note", meta: { source: "ai", note: "x" } },
		{ label: "a fallback without a note", meta: { source: "fallback" } },
		{ label: "an empty note", meta: { source: "fallback", note: "" } },
		{ label: "another source", meta: { source: "none" } },
		{
			label: "the old message field",
			meta: { source: "fallback", message: "x" },
		},
	])("rejects $label", ({ meta }) => {
		expect(aiMetaSchema.safeParse(meta).success).toBe(false);
	});

	it("has the sources the database allows", () => {
		expect(aiMetaSchema.options.map((o) => o.shape.source.value)).toEqual([
			...aiSources,
		]);
	});
});
