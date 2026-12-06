import { describe, expect, it } from "vitest";
import type { Skill } from "../../src/domain/data.js";
import { buildGraph, skillAliases } from "../../src/domain/graph.js";
import { loadDataset } from "../../src/load-data.js";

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

const names = (skills: readonly Skill[]): string[] => skills.map((s) => s.name);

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

	it("stops at a parent that is not in the list", () => {
		const partial = buildGraph([typescript]);

		expect(partial.ancestors(26)).toEqual([]);
	});

	it("throws when a chain leads into a cycle further up", () => {
		const cyclic = buildGraph([
			{ id: 1, name: "A", parent_id: 2 },
			{ id: 2, name: "B", parent_id: 3 },
			{ id: 3, name: "C", parent_id: 2 },
		]);

		expect(() => cyclic.ancestors(1)).toThrow(
			"skills.json has a parent cycle: skill 1 leads back to skill 2",
		);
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

	it("returns lists that callers cannot change", () => {
		// Checked by the type checker: each line must be a type error.
		const change = () => {
			// @ts-expect-error children() returns a readonly list
			graph.children(7).pop();
			// @ts-expect-error ancestors() returns a readonly list
			graph.ancestors(26).push(javascript);
		};

		expect(change).toBeTypeOf("function");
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
		expect(graph.findSkillByName("   ")).toBeUndefined();
	});

	it("treats several spaces inside a name as one", () => {
		const powerBi: Skill = {
			id: 1,
			name: "Microsoft Power BI",
			parent_id: null,
		};
		const withSpaces = buildGraph([powerBi]);

		expect(withSpaces.findSkillByName("microsoft   power bi")).toEqual(powerBi);
		expect(withSpaces.findSkillByName("Power  BI")).toEqual(powerBi);
	});

	it("prefers a skill with that exact name over an alias", () => {
		const go: Skill = { id: 1, name: "Go", parent_id: null };
		const both = buildGraph([golang, go]);

		expect(both.findSkillByName("go")).toEqual(go);
	});

	it("returns undefined for an alias whose skill is not in the graph", () => {
		expect(graph.findSkillByName("k8s")).toBeUndefined();
	});

	it("returns the first skill when two names differ only in case", () => {
		const first: Skill = { id: 1, name: "SQL", parent_id: null };
		const second: Skill = { id: 2, name: "sql", parent_id: null };

		expect(buildGraph([first, second]).findSkillByName("Sql")).toEqual(first);
	});
});

describe("an empty graph", () => {
	const empty = buildGraph([]);

	it("finds nothing", () => {
		expect(empty.getSkill(7)).toBeUndefined();
		expect(empty.ancestors(7)).toEqual([]);
		expect(empty.children(7)).toEqual([]);
		expect(empty.findSkillByName("TS")).toBeUndefined();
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
