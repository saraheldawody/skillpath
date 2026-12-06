import { describe, expect, it } from "vitest";
import type { Estimates, Prereq, Skill } from "../../src/domain/data.js";
import { computeGap, type GapItem } from "../../src/domain/gap.js";
import { buildGraph } from "../../src/domain/graph.js";
import {
	buildPath,
	hoursPerLevel,
	type Path,
	type PathData,
	weeksFor,
} from "../../src/domain/path.js";
import { loadDataset } from "../../src/load-data.js";

// A slice of the real data files, with the real ids.
const skills: Skill[] = [
	{ id: 7, name: "JavaScript", parent_id: null },
	{ id: 9, name: "React.js", parent_id: 7 },
	{ id: 21, name: "HTML", parent_id: null },
	{ id: 204, name: "Linux", parent_id: null },
	{ id: 13, name: "Docker", parent_id: null },
	{ id: 177, name: "DevOps", parent_id: null },
	{ id: 88, name: "Kubernetes", parent_id: 177 },
	{ id: 233, name: "Git", parent_id: null },
];
const pair = (before: number, after: number): Prereq => {
	const name = (id: number) => skills.find((s) => s.id === id)?.name ?? "";
	return { before, beforeName: name(before), after, afterName: name(after) };
};
const prereqs: Prereq[] = [pair(13, 88), pair(204, 13), pair(21, 9)];
const estimates: Estimates = {
	defaultHoursPerLevel: 8,
	overrides: [
		{ skillId: 88, skillName: "Kubernetes", hoursPerLevel: 15 },
		{ skillId: 233, skillName: "Git", hoursPerLevel: 4 },
		{ skillId: 21, skillName: "HTML", hoursPerLevel: 4 },
	],
};
const data: PathData = { graph: buildGraph(skills), prereqs, estimates };

const item = (
	skillId: number,
	targetLevel: number,
	reason: GapItem["reason"] = "goal",
	currentLevel = 0,
): GapItem => ({
	skillId,
	skillName: skills.find((s) => s.id === skillId)?.name ?? "",
	currentLevel,
	targetLevel,
	reason,
});

/** Builds the path and fails the test if there is none. */
function pathFor(gap: GapItem[], weeklyHours = 10): Path {
	const result = buildPath(gap, data, weeklyHours);
	if (!result.ok) throw new Error(result.error);
	return result.path;
}

const names = (path: Path): string[] =>
	path.steps.map((s) => skills.find((k) => k.id === s.skillId)?.name ?? "?");

describe("buildPath order", () => {
	it("puts Docker before Kubernetes, even when the gap lists Kubernetes first", () => {
		const path = pathFor([item(88, 3), item(13, 3)]);

		expect(names(path)).toEqual(["Docker", "Kubernetes"]);
	});

	it("puts JavaScript before React.js, its child", () => {
		const path = pathFor([item(9, 3), item(7, 3)]);

		expect(names(path)).toEqual(["JavaScript", "React.js"]);
	});

	it("follows a chain of prereq pairs", () => {
		const path = pathFor([item(88, 3), item(13, 3), item(204, 3)]);

		expect(names(path)).toEqual(["Linux", "Docker", "Kubernetes"]);
	});

	it("keeps the order through a skill that is not in the path", () => {
		// Linux -> Docker -> Kubernetes, and the user already knows Docker.
		// Kubernetes (15 h) is shorter than Linux (24 h), so only the rule puts Linux first.
		const path = pathFor([item(88, 1), item(204, 3)]);

		expect(names(path)).toEqual(["Linux", "Kubernetes"]);
	});

	it("puts React.js after both its parent and its prereq pair", () => {
		// React.js needs both JavaScript (parent) and HTML (prereq pair).
		const path = pathFor([item(9, 3), item(7, 3), item(21, 3)]);

		expect(names(path).indexOf("React.js")).toBe(2);
	});

	it("puts prerequisite steps first when several steps are free", () => {
		const path = pathFor([item(233, 3), item(7, 2, "prerequisite")]);

		expect(names(path)).toEqual(["JavaScript", "Git"]);
	});

	it("then puts shorter steps first", () => {
		// Git is 3 x 4 = 12 hours, JavaScript 3 x 8 = 24 hours.
		const path = pathFor([item(7, 3), item(233, 3)]);

		expect(names(path)).toEqual(["Git", "JavaScript"]);
	});

	it("then keeps the gap's order, so the same gap always gives the same path", () => {
		const path = pathFor([item(13, 3), item(204, 1), item(7, 3)]);

		// Linux is 8 hours; Docker and JavaScript are both 24, so the gap order decides.
		expect(names(path)).toEqual(["Linux", "Docker", "JavaScript"]);
	});

	it("lets a short step wait when it depends on a long one", () => {
		// Kubernetes (15 h) is shorter than Docker (32 h) but needs it, so it waits.
		// Git (12 h) is free and the shortest, so it goes first.
		const path = pathFor([item(88, 1), item(13, 4), item(233, 3)]);

		expect(names(path)).toEqual(["Git", "Docker", "Kubernetes"]);
	});
});

describe("buildPath steps and totals", () => {
	it("gives each step its levels, hours and reason", () => {
		const path = pathFor([item(88, 3, "goal", 1)]);

		expect(path.steps).toEqual([
			{ skillId: 88, fromLevel: 1, toLevel: 3, hours: 30, reason: "goal" },
		]);
	});

	it("uses the default hours per level when a skill has no override", () => {
		expect(pathFor([item(13, 4)]).steps[0]?.hours).toBe(32);
	});

	it("adds up the hours and rounds the weeks up", () => {
		// Kubernetes 45 + Docker 24 = 69 hours; 69 / 10 = 6.9, so 7 weeks.
		const path = pathFor([item(88, 3), item(13, 3)]);

		expect(path.totalHours).toBe(69);
		expect(path.weeks).toBe(7);
	});

	it("does not add a week when the hours divide evenly", () => {
		expect(pathFor([item(13, 3)], 12).weeks).toBe(2);
	});

	it("gives an empty path for an empty gap", () => {
		expect(pathFor([])).toEqual({ steps: [], totalHours: 0, weeks: 0 });
	});
});

describe("buildPath with a cycle in the data", () => {
	it("returns an error naming the skills it cannot order, instead of throwing", () => {
		const cyclic = { ...data, prereqs: [...prereqs, pair(88, 13)] };

		const result = buildPath(
			[item(88, 3), item(13, 3), item(233, 3)],
			cyclic,
			10,
		);

		expect(result).toEqual({
			ok: false,
			error:
				"the data files have a cycle, so these skills cannot be put in order: Kubernetes, Docker",
			skillIds: [88, 13],
		});
	});

	it("returns an error for a skill that must come before itself", () => {
		const cyclic = { ...data, prereqs: [pair(13, 13)] };

		expect(buildPath([item(13, 3)], cyclic, 10)).toMatchObject({
			ok: false,
			skillIds: [13],
		});
	});

	it("still builds the path when the cycle is among skills it does not need", () => {
		const cyclic = { ...data, prereqs: [...prereqs, pair(88, 13)] };

		expect(buildPath([item(233, 3)], cyclic, 10)).toMatchObject({ ok: true });
	});

	it("does not loop forever on a cycle between skills outside the path", () => {
		const cyclic = {
			...data,
			prereqs: [pair(13, 88), pair(88, 13), pair(233, 13)],
		};

		expect(buildPath([item(233, 3)], cyclic, 10)).toMatchObject({ ok: true });
	});
});

describe("hoursPerLevel and weeksFor", () => {
	it("uses an override, or else the default", () => {
		expect(hoursPerLevel(88, estimates)).toBe(15);
		expect(hoursPerLevel(13, estimates)).toBe(8);
	});

	it("rounds weeks up", () => {
		expect(weeksFor(45, 10)).toBe(5);
		expect(weeksFor(40, 10)).toBe(4);
		expect(weeksFor(0, 10)).toBe(0);
	});

	it("throws for weekly hours below 1", () => {
		expect(() => weeksFor(45, 0)).toThrow(RangeError);
	});
});

describe("with the real data files", () => {
	const dataset = loadDataset();
	const graph = buildGraph(dataset.skills);
	const real: PathData = {
		graph,
		prereqs: dataset.prereqs,
		estimates: dataset.estimates,
	};

	it.each(dataset.roles.map((r) => [r.id] as const))(
		"%s: a path for a user who knows nothing keeps every order rule",
		(roleId) => {
			const gap = computeGap(
				{ skills: [], goal: { kind: "role", roleId }, gapChoices: [] },
				{ graph, roles: dataset.roles },
			);

			const result = buildPath(gap, real, 10);

			expect(result.ok).toBe(true);
			if (!result.ok) return;
			const position = new Map(result.path.steps.map((s, i) => [s.skillId, i]));
			const mustPrecede = (before: number, after: number) => {
				const a = position.get(before);
				const b = position.get(after);
				if (a !== undefined && b !== undefined) expect(a).toBeLessThan(b);
			};
			for (const step of result.path.steps) {
				for (const parent of graph.ancestors(step.skillId)) {
					mustPrecede(parent.id, step.skillId);
				}
			}
			for (const p of dataset.prereqs) mustPrecede(p.before, p.after);
			expect(result.path.steps).toHaveLength(gap.length);
		},
	);
});
