import { describe, expect, it } from "vitest";
import {
	checkGoalSkills,
	findSkillsInText,
	type GoalSkillsAnswer,
	goalSkillsAnswerSchema,
} from "../../src/domain/goal-skills.js";
import { buildGraph } from "../../src/domain/graph.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const graph = buildGraph(dataset.skills);

function skill(name: string) {
	const found = graph.findSkillByName(name);
	if (found === undefined) throw new Error(`no skill named ${name}`);
	return found;
}

/** An answer item for a graph skill, as the AI would give it. */
const pick = (name: string, level = 3) => ({
	skillId: skill(name).id,
	level,
	why: `needs ${name}`,
});

const answer = (...skills: GoalSkillsAnswer["skills"]) => ({ skills });

describe("goalSkillsAnswerSchema", () => {
	it("accepts the answer shape, with customName optional", () => {
		const parsed = goalSkillsAnswerSchema.safeParse({
			skills: [
				{ skillId: 75, level: 3, why: "a" },
				{ skillId: null, customName: "Vector databases", level: 2, why: "b" },
			],
		});

		expect(parsed.success).toBe(true);
	});

	it.each([0, 6, 2.5])("rejects level %d", (level) => {
		const parsed = goalSkillsAnswerSchema.safeParse({
			skills: [{ skillId: 75, level, why: "a" }],
		});

		expect(parsed.success).toBe(false);
	});
});

describe("checkGoalSkills (D19)", () => {
	it("keeps graph skills with their name, level and why, in the AI's order", () => {
		expect(
			checkGoalSkills(answer(pick("RAG", 3), pick("Python", 4)), graph),
		).toEqual([
			{
				skillId: skill("RAG").id,
				skillName: "RAG",
				level: 3,
				why: "needs RAG",
			},
			{
				skillId: skill("Python").id,
				skillName: "Python",
				level: 4,
				why: "needs Python",
			},
		]);
	});

	it("labels a named skill the graph does not have", () => {
		expect(
			checkGoalSkills(
				answer({
					skillId: null,
					customName: "Vector databases",
					level: 2,
					why: "stores embeddings",
				}),
				graph,
			),
		).toEqual([
			{
				customName: "Vector databases",
				level: 2,
				why: "stores embeddings",
				label: "not in skill graph",
			},
		]);
	});

	it("removes an id the graph does not have, keeping the skill only if it has a name", () => {
		const checked = checkGoalSkills(
			answer(
				{ skillId: 9999, level: 3, why: "made up" },
				{ skillId: 9998, customName: "Pinecone", level: 2, why: "vectors" },
			),
			graph,
		);

		expect(checked).toEqual([
			{
				customName: "Pinecone",
				level: 2,
				why: "vectors",
				label: "not in skill graph",
			},
		]);
	});

	it("turns a name the graph knows into that graph skill", () => {
		const checked = checkGoalSkills(
			answer(
				{ skillId: null, customName: " python ", level: 4, why: "a" },
				{ skillId: 9999, customName: "k8s", level: 2, why: "b" },
			),
			graph,
		);

		expect(checked).toEqual([
			{ skillId: skill("Python").id, skillName: "Python", level: 4, why: "a" },
			{
				skillId: skill("Kubernetes").id,
				skillName: "Kubernetes",
				level: 2,
				why: "b",
			},
		]);
	});

	it("drops repeats, keeping the first", () => {
		const checked = checkGoalSkills(
			answer(
				pick("Python", 4),
				pick("Python", 2),
				{ skillId: null, customName: "PYTHON", level: 1, why: "x" },
				{ skillId: null, customName: "Pinecone", level: 2, why: "a" },
				{ skillId: null, customName: "pinecone", level: 3, why: "b" },
			),
			graph,
		);

		expect(
			checked.map((s) => ("skillId" in s ? s.skillName : s.customName)),
		).toEqual(["Python", "Pinecone"]);
		expect(checked[0]?.level).toBe(4);
	});

	it("keeps at most 8 skills, counted after the checks", () => {
		const names = [
			"SQL",
			"JavaScript",
			"Python",
			"PostgreSQL",
			"TypeScript",
			"Node.js",
			"AWS",
			"MySQL",
			"Docker",
			"Git",
		];
		const checked = checkGoalSkills(
			answer(
				{ skillId: 9999, level: 3, why: "made up" },
				...names.map((name) => pick(name)),
			),
			graph,
		);

		expect(checked.map((s) => ("skillId" in s ? s.skillName : ""))).toEqual(
			names.slice(0, 8),
		);
	});

	it("tidies the text: spaces collapsed, why cut at 200 and names at 100 characters", () => {
		const checked = checkGoalSkills(
			answer(
				{ ...pick("Python"), why: `  uses\n  ${"x".repeat(300)}` },
				{ skillId: null, customName: "y".repeat(150), level: 2, why: "b" },
			),
			graph,
		);

		expect(checked[0]?.why).toBe(`uses ${"x".repeat(195)}`);
		expect(checked[1]).toMatchObject({ customName: "y".repeat(100) });
	});

	it("removes an id that is not a whole number", () => {
		expect(
			checkGoalSkills(answer({ skillId: 75.5, level: 3, why: "a" }), graph),
		).toEqual([]);
	});

	it("drops a skill with no id and a blank name", () => {
		expect(
			checkGoalSkills(
				answer({ skillId: null, customName: "  ", level: 2, why: "a" }),
				graph,
			),
		).toEqual([]);
		expect(
			checkGoalSkills(answer({ skillId: null, level: 2, why: "a" }), graph),
		).toEqual([]);
	});
});

const namesIn = (text: string) =>
	findSkillsInText(text, graph).map((s) => ("skillId" in s ? s.skillName : ""));

describe("findSkillsInText (D20)", () => {
	it("finds skill names in the goal, at level 3, saying where they came from", () => {
		expect(
			findSkillsInText(
				"I want to build a RAG chatbot in Python for my team",
				graph,
			),
		).toEqual([
			{
				skillId: skill("RAG").id,
				skillName: "RAG",
				level: 3,
				why: '"RAG" is in your goal',
			},
			{
				skillId: skill("Python").id,
				skillName: "Python",
				level: 3,
				why: '"Python" is in your goal',
			},
		]);
	});

	it("prefers the longest name: REST API over API, Spring Boot over Spring", () => {
		expect(namesIn("A REST API with Spring Boot and an API gateway")).toEqual([
			"REST API",
			"Spring Boot",
			"API",
		]);
	});

	it("keeps names with dots and symbols whole, without the punctuation around them", () => {
		expect(namesIn('Apps in (Node.js), C#, .NET and "C++".')).toEqual([
			"Node.js",
			"C#",
			".NET",
			"C++",
		]);
		expect(namesIn("Python/Django;Flask")).toEqual([
			"Python",
			"Django",
			"Flask",
		]);
	});

	it("knows short names, such as k8s and TS", () => {
		expect(namesIn("Deploy with k8s, written in TS")).toEqual([
			"Kubernetes",
			"TypeScript",
		]);
	});

	it("counts everyday words only with a capital letter", () => {
		expect(
			namesIn(
				"I want to go further, react fast, design and express what comes next on mobile",
			),
		).toEqual([]);
		expect(namesIn("Go, React, Design, Express and Mobile")).toEqual([
			"Golang",
			"React.js",
			"Design",
			"Express.js",
			"Mobile",
		]);
	});

	it("names each skill once, in the order it first appears", () => {
		expect(namesIn("Docker, Python, then docker again and python")).toEqual([
			"Docker",
			"Python",
		]);
	});

	it("finds at most 8 skills", () => {
		expect(
			namesIn(
				"SQL JavaScript Python PostgreSQL TypeScript Node.js AWS MySQL Docker Git",
			),
		).toHaveLength(8);
	});

	it("finds nothing in a goal without skill names", () => {
		expect(findSkillsInText("I want a better job", graph)).toEqual([]);
	});

	it("finds every skill in skills.json, written as it is there", () => {
		for (const { id, name } of dataset.skills) {
			expect(
				findSkillsInText(`I want to learn ${name}.`, graph).map((s) =>
					"skillId" in s ? s.skillId : undefined,
				),
				name,
			).toEqual([id]);
		}
	});
});
