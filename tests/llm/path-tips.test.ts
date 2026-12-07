import { describe, expect, it } from "vitest";
import { buildGraph } from "../../src/domain/graph.js";
import type { ProfileSkill } from "../../src/domain/profile.js";
import { createFakeClient, type FakeReply } from "../../src/llm/fake-client.js";
import {
	type PromptStep,
	pathTipsPrompt,
	pathTipsSystem,
	suggestPathTips,
	tipsNotAvailable,
} from "../../src/llm/path-tips.js";
import { loadDataset } from "../../src/load-data.js";
import {
	clientWithFakeAnthropic,
	unsupportedSchemaKeywords,
} from "./fake-anthropic.js";

const graph = buildGraph(loadDataset().skills);

// Real ids: DevOps 177, Docker 13, Kubernetes 88, Python 75.
const steps: PromptStep[] = [
	{
		skillId: 177,
		skillName: "DevOps",
		fromLevel: 0,
		toLevel: 2,
		hours: 16,
		reason: "prerequisite",
	},
	{
		skillId: 13,
		skillName: "Docker",
		fromLevel: 0,
		toLevel: 3,
		hours: 24,
		reason: "goal",
	},
];

const skills: ProfileSkill[] = [
	{ skillId: 75, level: 4 },
	{ customName: "Ansible", level: 2 },
];

const dockerTip = {
	skillId: 13,
	action: "shorten",
	hours: 16,
	basedOn: "Ansible",
	reason: "Ansible taught you how servers are set up",
};

function suggest(first: FakeReply, mySkills = skills, mySteps = steps) {
	const llm = createFakeClient(first);
	const result = suggestPathTips(mySteps, mySkills, { llm, graph });
	return { llm, result };
}

describe("suggestPathTips (D21)", () => {
	it("gives the checked changes, with source ai", async () => {
		const { result } = suggest({
			answer: {
				steps: [
					{
						skillId: 177,
						action: "skip",
						basedOn: "Python",
						reason: "Python covers this",
					},
					dockerTip,
					{
						skillId: 9999,
						action: "skip",
						basedOn: "Python",
						reason: "Python",
					},
				],
			},
		});

		const { meta, changes } = await result;
		expect(meta).toEqual({ source: "ai" });
		expect([...changes]).toEqual([
			[177, { action: "skip", reason: "Python covers this" }],
			[13, { action: "shorten", hours: 16, reason: dockerTip.reason }],
		]);
	});

	it("gives source ai with no changes when the AI keeps every step", async () => {
		const { result } = suggest({
			answer: { steps: [{ skillId: 13, action: "keep" }] },
		});

		expect(await result).toEqual({
			changes: new Map(),
			meta: { source: "ai" },
		});
	});

	it("asks the AI with the feature name, the rules and the prompt", async () => {
		const { llm, result } = suggest({ answer: { steps: [] } });
		await result;

		expect(llm.requests).toEqual([
			{
				feature: "path-tips",
				system: pathTipsSystem,
				prompt: pathTipsPrompt(
					[
						{ name: "Python", level: 4, skillId: 75 },
						{ name: "Ansible", level: 2, skillId: undefined },
					],
					steps,
				),
			},
		]);
	});

	it.each<FakeReply>([
		{ error: { kind: "provider-down" } },
		{ error: { kind: "disabled" } },
		{ error: { kind: "circuit-open" } },
		{ error: { kind: "invalid-output", detail: "steps: expected array" } },
	])(
		"falls back with no changes when the AI fails: $error.kind",
		async (reply) => {
			const { result } = suggest(reply);

			expect(await result).toEqual({
				changes: new Map(),
				meta: { source: "fallback", note: "AI tips not available right now" },
			});
			expect(tipsNotAvailable).toBe("AI tips not available right now");
		},
	);

	it.each<{ label: string; mySkills: ProfileSkill[]; mySteps: PromptStep[] }>([
		{ label: "the path has no steps", mySkills: skills, mySteps: [] },
		{ label: "the user lists no skills", mySkills: [], mySteps: steps },
		{
			label: "no listed skill is in the graph or named",
			mySkills: [{ skillId: 9999, level: 3 }],
			mySteps: steps,
		},
	])(
		"does not ask the AI, and gives no meta, when $label",
		async ({ mySkills, mySteps }) => {
			const { llm, result } = suggest(
				{ answer: { steps: [] } },
				mySkills,
				mySteps,
			);

			// toStrictEqual: meta must be left out, not set to undefined.
			expect(await result).toStrictEqual({ changes: new Map() });
			expect(llm.requests).toEqual([]);
		},
	);
});

describe("pathTipsPrompt", () => {
	it("lists the user's skills by name and level, and each step with its id, levels, hours and reason", () => {
		expect(
			pathTipsPrompt([{ name: "Python", level: 4, skillId: 75 }], steps),
		).toBe(
			[
				"Learner's skills:",
				"<skills>",
				"Python: 4",
				"</skills>",
				"",
				'Path steps, as "id: skill, levels, hours, why it is in the path":',
				"177: DevOps, level 0 to 2, 16 hours, prerequisite",
				"13: Docker, level 0 to 3, 24 hours, goal",
			].join("\n"),
		);
	});
});

describe("suggestPathTips through the real AI SDK provider", () => {
	it("sends a schema Claude accepts and checks the answer", async () => {
		const { llm, sent } = clientWithFakeAnthropic({ steps: [dockerTip] });

		const { meta, changes } = await suggestPathTips(steps, skills, {
			llm,
			graph,
		});

		expect(meta).toEqual({ source: "ai" });
		expect(changes.get(13)).toEqual({
			action: "shorten",
			hours: 16,
			reason: dockerTip.reason,
		});
		const schema = JSON.stringify(sent[0]?.output_config.format.schema);
		for (const keyword of unsupportedSchemaKeywords) {
			expect(schema).not.toContain(`"${keyword}"`);
		}
		expect(schema).toContain('"enum":["keep","shorten","skip"]');
	});
});
