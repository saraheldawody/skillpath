import { describe, expect, it } from "vitest";
import { loadDataset } from "../load-data.js";
import type { Skill } from "./data.js";
import { buildGraph, skillAliases } from "./graph.js";

// A small slice of skills.json, with the real ids and names.
const javascript: Skill = { id: 7, name: "JavaScript", parent_id: null };
const typescript: Skill = { id: 26, name: "TypeScript", parent_id: 7 };
const nodejs: Skill = { id: 33, name: "Node.js", parent_id: 7 };
const angular: Skill = { id: 181, name: "Angular", parent_id: 26 };
const golang: Skill = { id: 52, name: "Golang", parent_id: null };
const docker: Skill = { id: 13, name: "Docker", parent_id: null };

const graph = buildGraph([
	javascript,
	typescript,
	nodejs,
	angular,
	golang,
	docker,
]);

const names = (skills: Skill[]): string[] => skills.map((s) => s.name);

describe("getSkill", () => {
	it("returns the skill with that id", () => {
		expect(graph.getSkill(26)).toEqual(typescript);
	});

	it("returns undefined for an unknown id", () => {
		expect(graph.getSkill(9999)).toBeUndefined();
	});
});

describe("ancestors", () => {
	it("gives JavaScript for TypeScript", () => {
		expect(graph.ancestors(26)).toEqual([javascript]);
	});

	it("lists parent, then grandparent", () => {
		expect(names(graph.ancestors(181))).toEqual(["TypeScript", "JavaScript"]);
	});

	it("is empty for a root skill and for an unknown id", () => {
		expect(graph.ancestors(7)).toEqual([]);
		expect(graph.ancestors(9999)).toEqual([]);
	});

	it("throws instead of looping forever on a parent cycle", () => {
		const cyclic = buildGraph([
			{ id: 1, name: "A", parent_id: 2 },
			{ id: 2, name: "B", parent_id: 1 },
		]);

		expect(() => cyclic.ancestors(1)).toThrow(
			"skills.json has a parent cycle: skill 1 leads back to skill 1",
		);
	});
});

describe("children", () => {
	it("returns direct children only, in file order", () => {
		expect(names(graph.children(7))).toEqual(["TypeScript", "Node.js"]);
	});

	it("is empty for a leaf skill and for an unknown id", () => {
		expect(graph.children(13)).toEqual([]);
		expect(graph.children(9999)).toEqual([]);
	});

	it("returns a copy that callers cannot use to change the graph", () => {
		graph.children(7).pop();

		expect(graph.children(7)).toHaveLength(2);
	});
});

describe("findSkillByName", () => {
	it("ignores case and surrounding spaces", () => {
		expect(graph.findSkillByName("typescript")).toEqual(typescript);
		expect(graph.findSkillByName("  TYPESCRIPT ")).toEqual(typescript);
		expect(graph.findSkillByName("node.JS")).toEqual(nodejs);
	});

	it("resolves simple aliases", () => {
		expect(graph.findSkillByName("Go")).toEqual(golang);
		expect(graph.findSkillByName("TS")).toEqual(typescript);
		expect(graph.findSkillByName("js")).toEqual(javascript);
	});

	it("returns undefined for an unknown name", () => {
		expect(graph.findSkillByName("Rust")).toBeUndefined();
		expect(graph.findSkillByName("")).toBeUndefined();
	});
});

describe("with the real skills.json", () => {
	const real = buildGraph(loadDataset().skills);

	it("gives [JavaScript] as the ancestors of TypeScript", () => {
		const ts = real.findSkillByName("TypeScript");

		expect(ts).toBeDefined();
		expect(names(real.ancestors(ts?.id ?? 0))).toEqual(["JavaScript"]);
	});

	it("resolves every alias to a skill that exists", () => {
		for (const [alias, target] of Object.entries(skillAliases)) {
			expect(real.findSkillByName(alias)?.name, alias).toBe(target);
		}
	});
});
