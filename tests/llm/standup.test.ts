import { describe, expect, it } from "vitest";
import { createFakeClient, type FakeReply } from "../../src/llm/fake-client.js";
import {
	standupNote,
	standupPrompt,
	standupSystem,
	standupTask,
} from "../../src/llm/standup.js";
import { loadDataset } from "../../src/load-data.js";
import {
	clientWithFakeAnthropic,
	unsupportedSchemaKeywords,
} from "./fake-anthropic.js";

const dataset = loadDataset();
const dockerfile = dataset.tasks.find(
	(t) => t.id === "docker-write-dockerfile",
);
if (dockerfile === undefined) throw new Error("no task");
const step = { skillName: "Docker", fromLevel: 0, toLevel: 3, currentLevel: 1 };
const partOf = { id: dockerfile.id, description: dockerfile.description };

function today(reply: FakeReply, current = dockerfile) {
	const llm = createFakeClient(reply);
	return { llm, result: standupTask(step, current, llm) };
}

describe("standupTask (D38)", () => {
	it("gives the AI's first piece, with the task it is part of", async () => {
		const { result, llm } = today({
			answer: {
				pieces: [
					"Write a Dockerfile with FROM, COPY and CMD for a hello-world Node.js app.",
					"Build the image and run it.",
				],
			},
		});

		expect(await result).toEqual({
			task: "Write a Dockerfile with FROM, COPY and CMD for a hello-world Node.js app.",
			partOf,
			meta: { source: "ai" },
		});
		expect(llm.requests).toEqual([
			{
				feature: "standup",
				system: standupSystem,
				prompt: standupPrompt(step, dockerfile),
			},
		]);
	});

	it("falls back to the task itself when AI is off", async () => {
		const { result } = today({ error: { kind: "disabled" } });

		expect(await result).toEqual({
			task: dockerfile.description,
			partOf,
			meta: {
				source: "fallback",
				note: "AI is not available right now, so today's task is your step's next task as it is.",
			},
		});
	});

	it("falls back when the AI's piece has a link, and says the answer could not be used", async () => {
		const { result } = today({
			answer: { pieces: ["Follow the tutorial at www.example.com"] },
		});

		expect(await result).toMatchObject({
			task: dockerfile.description,
			meta: {
				source: "fallback",
				note: "The AI's answer could not be used, so today's task is your step's next task as it is.",
			},
		});
	});

	it("falls back when the answer does not match the schema", async () => {
		const { result } = today({ answer: { steps: ["Do it."] } });

		expect(await result).toMatchObject({
			task: dockerfile.description,
			meta: { source: "fallback" },
		});
	});

	it("gives the challenge's line for a step with no task to do", async () => {
		// Called directly: undefined would turn on today's default task.
		const llm = createFakeClient({ error: { kind: "timeout" } });

		expect(await standupTask(step, undefined, llm)).toEqual({
			task: "Read the official intro to Docker for 20 minutes.",
			partOf: null,
			meta: {
				source: "fallback",
				note: "AI is not available right now, so today's task is a general one for this skill.",
			},
		});
	});
});

describe("standupPrompt and standupSystem (D38)", () => {
	it("send the skill, the levels and the task, and nothing the user typed", () => {
		expect(standupPrompt(step, dockerfile)).toBe(
			"Skill: Docker\nLevels: from 0 to 3 (1 basics, 5 expert); the learner is at level 1 now.\nTask: Write a Dockerfile for a small Node.js app and run it locally.",
		);
		expect(standupPrompt(step, undefined)).toContain(
			"Task: there is no listed task to do for this skill, so split the work left to reach level 3.",
		);
	});

	it("ask for 20-minute pieces and forbid links and course names", () => {
		expect(standupSystem).toContain("pieces of about 20 minutes each");
		expect(standupSystem).toContain(
			"Do not include links, web addresses, website names or course names.",
		);
	});
});

describe("standupNote (D38)", () => {
	it("says why the AI was not used and what was used instead", () => {
		expect(standupNote(true, false)).toBe(
			"The AI's answer could not be used, so today's task is a general one for this skill.",
		);
	});
});

describe("the standup schema sent to the model (D38)", () => {
	it("has no keyword Claude's structured outputs refuse, and the answer passes", async () => {
		const piece = "Write the Dockerfile's FROM and COPY lines.";
		const { llm, sent } = clientWithFakeAnthropic({ pieces: [piece] });

		const result = await standupTask(step, dockerfile, llm);

		expect(result).toMatchObject({ task: piece, meta: { source: "ai" } });
		const schema = JSON.stringify(sent[0]?.output_config.format.schema);
		for (const keyword of unsupportedSchemaKeywords) {
			expect(schema).not.toContain(`"${keyword}"`);
		}
	});
});
