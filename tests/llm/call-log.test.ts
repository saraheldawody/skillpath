import { describe, expect, it } from "vitest";
import { z } from "zod";
import { maxAiCalls } from "../../src/domain/ai-meta.js";
import {
	type AiCall,
	createCallLog,
	recordCalls,
} from "../../src/llm/call-log.js";
import { createFakeClient, type FakeReply } from "../../src/llm/fake-client.js";

const start = Date.parse("2026-12-08T15:00:00.000Z");
const schema = z.object({ pieces: z.array(z.string()) });
const request = { feature: "standup", schema, system: "s", prompt: "p" };

/** A log, and a client that records into it, on a clock that gives these times. */
function recording(times: number[], ...replies: [FakeReply, ...FakeReply[]]) {
	const log = createCallLog();
	const clock = [...times];
	const llm = recordCalls(
		createFakeClient(...replies),
		log,
		() => clock.shift() ?? 0,
	);
	return { log, llm };
}

const call = (feature: string): AiCall => ({
	feature,
	at: "2026-12-08T15:00:00.000Z",
	ms: 1,
	outcome: "ok",
	reason: null,
});

describe("recordCalls (D39)", () => {
	it("logs the feature, start time, whole ms and ok, and gives the answer as it is", async () => {
		const { log, llm } = recording([start, start + 12.6], {
			answer: { pieces: ["Write a Dockerfile."] },
		});

		expect(await llm.generate(request)).toEqual({
			ok: true,
			value: { pieces: ["Write a Dockerfile."] },
		});
		expect(log.list()).toEqual([
			{
				feature: "standup",
				at: "2026-12-08T15:00:00.000Z",
				ms: 13,
				outcome: "ok",
				reason: null,
			},
		]);
	});

	it("logs an error as a fallback with its kind only, and gives the error as it is", async () => {
		const { log, llm } = recording([start, start + 5], {
			answer: { steps: [] },
		});

		expect(await llm.generate(request)).toMatchObject({
			ok: false,
			error: { kind: "invalid-output" },
		});
		expect(log.list()).toEqual([
			{
				feature: "standup",
				at: "2026-12-08T15:00:00.000Z",
				ms: 5,
				outcome: "fallback",
				reason: "invalid-output",
			},
		]);
	});

	it("logs the coach's agent runs too", async () => {
		const { log, llm } = recording(
			[start, start + 900, start + 1000, start + 1000],
			{ agent: { reply: "Docker comes first." } },
			{ error: { kind: "timeout" } },
		);
		const run = {
			feature: "negotiator",
			system: "s",
			messages: [{ role: "user" as const, text: "Why Docker?" }],
			tools: [],
			maxSteps: 3,
		};

		expect(await llm.runAgent(run)).toEqual({
			ok: true,
			value: "Docker comes first.",
		});
		await llm.runAgent(run);

		expect(log.list()).toEqual([
			expect.objectContaining({
				feature: "negotiator",
				ms: 0,
				outcome: "fallback",
				reason: "timeout",
			}),
			expect.objectContaining({
				feature: "negotiator",
				ms: 900,
				outcome: "ok",
			}),
		]);
	});
});

describe("createCallLog (D39)", () => {
	it("keeps the newest calls first, up to its limit", () => {
		const log = createCallLog(3);
		for (const feature of ["a", "b", "c", "d", "e"]) log.add(call(feature));

		expect(log.list().map((c) => c.feature)).toEqual(["e", "d", "c"]);
	});

	it("keeps the last 50 by default", () => {
		const log = createCallLog();
		for (let i = 0; i <= maxAiCalls; i++) log.add(call(`f${i}`));

		expect(maxAiCalls).toBe(50);
		expect(log.list()).toHaveLength(50);
		expect(log.list()[0]?.feature).toBe("f50");
	});
});
