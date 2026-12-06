import { describe, expect, it } from "vitest";
import { secret } from "../../src/config.js";
import { buildGraph } from "../../src/domain/graph.js";
import {
	anthropicModel,
	createAiSdkClient,
} from "../../src/llm/ai-sdk-client.js";
import { createFakeClient, type FakeReply } from "../../src/llm/fake-client.js";
import {
	fallbackMessages,
	goalSkillsPrompt,
	goalSkillsSystem,
	understandGoal,
} from "../../src/llm/understand-goal.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const graph = buildGraph(dataset.skills);
const goal = "I want to build a RAG chatbot for my team in Python";

function idOf(name: string): number {
	const found = graph.findSkillByName(name);
	if (found === undefined) throw new Error(`no skill named ${name}`);
	return found.id;
}

function understand(first: FakeReply, text = goal) {
	const llm = createFakeClient(first);
	const result = understandGoal(text, {
		llm,
		graph,
		skills: dataset.skills,
		roles: dataset.roles,
	});
	return { llm, result };
}

const roles = dataset.roles.map(({ id, name }) => ({ id, name }));

/** The fallback for `goal`: RAG and Python found in the text. */
const foundInGoal = [
	{
		skillId: idOf("RAG"),
		skillName: "RAG",
		level: 3,
		why: '"RAG" is in your goal',
	},
	{
		skillId: idOf("Python"),
		skillName: "Python",
		level: 3,
		why: '"Python" is in your goal',
	},
];

describe("understandGoal (D19)", () => {
	it("gives the AI's checked skills, with source ai", async () => {
		const { result } = understand({
			answer: {
				skills: [
					{ skillId: idOf("RAG"), level: 3, why: "the core idea" },
					{ skillId: 9999, level: 3, why: "made up" },
					{
						skillId: null,
						customName: "Vector databases",
						level: 2,
						why: "stores embeddings",
					},
				],
			},
		});

		expect(await result).toEqual({
			source: "ai",
			skills: [
				{
					skillId: idOf("RAG"),
					skillName: "RAG",
					level: 3,
					why: "the core idea",
				},
				{
					customName: "Vector databases",
					level: 2,
					why: "stores embeddings",
					label: "not in skill graph",
				},
			],
		});
	});

	it("asks the AI with the goal and every skill's id and name, nothing more", async () => {
		const { llm, result } = understand({ answer: { skills: [] } });
		await result;

		expect(llm.requests).toEqual([
			{
				feature: "goal-skills",
				system: goalSkillsSystem,
				prompt: goalSkillsPrompt(goal, dataset.skills),
			},
		]);
	});

	it("builds the prompt from ids and names only, with the goal marked as the learner's text", () => {
		expect(
			goalSkillsPrompt("Build a chatbot", [
				{ id: 7, name: "JavaScript", parent_id: null },
				{ id: 26, name: "TypeScript", parent_id: 7 },
			]),
		).toBe(
			"Skills:\n7: JavaScript\n26: TypeScript\n\nGoal:\n<goal>\nBuild a chatbot\n</goal>",
		);
	});

	it.each([
		{ kind: "timeout" },
		{ kind: "disabled" },
		{ kind: "circuit-open" },
		{ kind: "invalid-output", detail: "the answer did not match the schema" },
	] as const)(
		"falls back to the goal's words when the AI fails: %o",
		async (error) => {
			const { result } = understand({ error });

			expect(await result).toEqual({
				source: "fallback",
				skills: foundInGoal,
				message: fallbackMessages.aiUnavailable,
				roles,
			});
		},
	);

	it("falls back when nothing in the AI's answer passes the checks", async () => {
		const { result } = understand({
			answer: { skills: [{ skillId: 9999, level: 3, why: "made up" }] },
		});

		expect(await result).toEqual({
			source: "fallback",
			skills: foundInGoal,
			message: fallbackMessages.aiUnusable,
			roles,
		});
	});

	it("offers the roles, and says so, when the goal has no skill names", async () => {
		const { result } = understand(
			{ error: { kind: "disabled" } },
			"I want a better job",
		);

		expect(await result).toEqual({
			source: "fallback",
			skills: [],
			message: fallbackMessages.noneFound,
			roles,
		});
	});
});

describe("understandGoal through the real AI SDK provider", () => {
	// Only fetch is fake: this checks the request the provider builds from the
	// answer schema, and that a Messages API answer flows through the checks.
	it("sends a schema Claude accepts and checks the answer", async () => {
		const sent: { output_config: { format: { schema: unknown } } }[] = [];
		const fetch: typeof globalThis.fetch = async (_, init) => {
			sent.push(JSON.parse(String(init?.body)));
			return Response.json({
				id: "msg_test",
				type: "message",
				role: "assistant",
				model: "claude-opus-5-5",
				content: [
					{
						type: "text",
						text: JSON.stringify({
							skills: [{ skillId: idOf("RAG"), level: 3, why: "core" }],
						}),
					},
				],
				stop_reason: "end_turn",
				stop_sequence: null,
				usage: { input_tokens: 10, output_tokens: 5 },
			});
		};
		const llm = createAiSdkClient(
			anthropicModel("claude-opus-5-5", secret("test-key-not-real"), { fetch }),
			{ timeoutMs: 2000 },
		);

		const result = await understandGoal(goal, {
			llm,
			graph,
			skills: dataset.skills,
			roles: dataset.roles,
		});

		expect(result).toEqual({
			source: "ai",
			skills: [
				{ skillId: idOf("RAG"), skillName: "RAG", level: 3, why: "core" },
			],
		});
		// Structured outputs reject number, string and array limits.
		const schema = JSON.stringify(sent[0]?.output_config.format.schema);
		for (const keyword of [
			"minimum",
			"maximum",
			"minLength",
			"maxLength",
			"minItems",
			"maxItems",
		]) {
			expect(schema).not.toContain(`"${keyword}"`);
		}
		expect(schema).toContain("minimum: 1; maximum: 5.");
		expect(schema).not.toContain("9007199254740991");
	});
});
