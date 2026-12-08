import { afterEach, describe, expect, it, vi } from "vitest";
import { fallbackReply } from "../../src/agent/negotiator.js";
import { buildApp } from "../../src/app.js";
import { defaultMaxCallsPerHour, llmFaults } from "../../src/config.js";
import { openDatabase } from "../../src/db/client.js";
import type { LlmClient, LlmError } from "../../src/llm/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { faultClient } from "../../src/llm/fault.js";
import { tipsNotAvailable } from "../../src/llm/path-tips.js";
import {
	createResilientClient,
	type LlmLog,
} from "../../src/llm/resilient-client.js";
import { fallbackNotes } from "../../src/llm/understand-goal.js";
import { loadDataset } from "../../src/load-data.js";

// Step 3.9: no AI failure may turn into a 500. Every route that uses AI must
// still answer, with meta.source "fallback".

const dataset = loadDataset();
const apps: ReturnType<typeof buildApp>[] = [];

function start(llm: LlmClient) {
	const app = buildApp({ db: openDatabase(":memory:"), dataset, llm });
	apps.push(app);
	return app;
}

afterEach(async () => {
	vi.useRealTimers();
	await Promise.all(apps.splice(0).map((app) => app.close()));
});

const goalText = "I want to build a RAG chatbot in Python for my team";
// Python makes the path ask the AI for tips; it changes nothing in the gap.
// Real ids: Kubernetes 88, Docker 13, Python 75.
const profile = {
	name: "Sam",
	yearsOfExperience: 2,
	weeklyHours: 10,
	skills: [{ skillId: 75, level: 4 }],
	goal: { kind: "stack", skillIds: [88, 13] },
};

/**
 * Calls every route that uses AI, in the order a user would, and checks each
 * one answers with its fallback. `send` waits for one request to finish.
 */
async function expectFallbacksEverywhere(
	app: ReturnType<typeof buildApp>,
	send: <T>(request: Promise<T>) => Promise<T> = (request) => request,
) {
	const goal = await send(
		app.inject({
			method: "POST",
			url: "/goals/understand",
			body: { text: goalText },
		}),
	);
	expect(goal.statusCode).toBe(200);
	expect(goal.json()).toMatchObject({
		skills: [{ skillName: "RAG" }, { skillName: "Python" }],
		roles: dataset.roles.map(({ id, name }) => ({ id, name })),
		meta: { source: "fallback", note: fallbackNotes.aiUnavailable },
	});

	const created = await send(
		app.inject({ method: "POST", url: "/profiles", body: profile }),
	);
	expect(created.statusCode).toBe(201);
	const id = created.json<{ id: string }>().id;

	const built = await send(
		app.inject({ method: "POST", url: `/profiles/${id}/path` }),
	);
	expect(built.statusCode).toBe(201);
	const path = built.json();
	expect(path).toMatchObject({
		totalHours: 85,
		meta: { source: "fallback", note: tipsNotAvailable },
	});
	expect(
		path.steps.map((s: { skillName: string; tip: unknown }) => [
			s.skillName,
			s.tip,
		]),
	).toEqual([
		["DevOps", null],
		["Docker", null],
		["Kubernetes", null],
	]);

	const read = await send(
		app.inject({ method: "GET", url: `/profiles/${id}/path` }),
	);
	expect(read.statusCode).toBe(200);
	expect(read.json()).toEqual(path);

	// The path negotiator (D30): the fallback reply, and the path as it was.
	const talked = await send(
		app.inject({
			method: "POST",
			url: `/profiles/${id}/agent`,
			body: { message: "Why is Docker before Kubernetes?" },
		}),
	);
	expect(talked.statusCode).toBe(200);
	expect(talked.json()).toEqual({
		reply: fallbackReply,
		changes: [],
		confirmSkips: [],
		meta: { source: "fallback", note: "AI coach not available right now" },
	});
	const after = await send(
		app.inject({ method: "GET", url: `/profiles/${id}/path` }),
	);
	expect(after.json()).toEqual(path);
}

/** One error of every kind: a new kind does not compile here until it is added. */
const everyError = {
	timeout: { kind: "timeout" },
	"rate-limit": { kind: "rate-limit" },
	"provider-down": { kind: "provider-down" },
	"invalid-output": { kind: "invalid-output", detail: "steps: expected array" },
	"circuit-open": { kind: "circuit-open" },
	"over-budget": { kind: "over-budget" },
	disabled: { kind: "disabled" },
	rejected: { kind: "rejected", status: 401 },
} as const satisfies {
	[K in LlmError["kind"]]: Extract<LlmError, { kind: K }>;
};

describe("every AI route falls back when the AI fails (fake client)", () => {
	it.each(Object.values(everyError))("$kind", async (error) => {
		await expectFallbacksEverywhere(start(createFakeClient({ error })));
	});
});

describe("every AI route falls back once the hourly cap is used (D43)", () => {
	it("without calling the AI", async () => {
		const { log, attempts } = attemptsLog();
		const fake = createFakeClient({ error: { kind: "disabled" } });
		const app = start(createResilientClient(fake, { log, maxCallsPerHour: 0 }));

		await expectFallbacksEverywhere(app);

		expect(fake.requests).toEqual([]);
		expect(fake.agentRequests).toEqual([]);
		expect(attempts).toEqual([0, 0, 0]);
	});
});

/** A log that keeps the LLM call lines, to see how many attempts each took. */
function attemptsLog() {
	const attempts: unknown[] = [];
	const log: LlmLog = {
		info: () => {},
		warn: (fields) => {
			if ("attempts" in fields) attempts.push(fields.attempts);
		},
	};
	return { log, attempts };
}

/**
 * Lets one request finish while the resilient client waits between retries
 * with fake timers. Real setImmediate turns let Fastify do its own work.
 */
async function settle<T>(request: Promise<T>): Promise<T> {
	let done = false;
	const finished = request.finally(() => {
		done = true;
	});
	while (!done) {
		await vi.advanceTimersByTimeAsync(100);
		await new Promise((resolve) => setImmediate(resolve));
	}
	return finished;
}

describe("every AI route falls back with each LLM_FAULT, as the server wires the client", () => {
	// The server wraps the fault client in the resilient client (D17): the
	// first call retries or repairs, and later ones may find the circuit open.
	it.each(llmFaults)("LLM_FAULT=%s", async (fault) => {
		vi.useFakeTimers({ toFake: ["setTimeout"] });
		const { log, attempts } = attemptsLog();
		const app = start(
			createResilientClient(faultClient(fault), {
				log,
				maxCallsPerHour: defaultMaxCallsPerHour,
			}),
		);

		await expectFallbacksEverywhere(app, settle);

		// malformed: one repair; the others: two retries, then the circuit
		// opens. The agent run is never retried (D30).
		expect(attempts).toEqual(fault === "malformed" ? [2, 2, 1] : [3, 0, 0]);
	});
});
