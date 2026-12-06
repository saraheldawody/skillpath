import { describe, expect, it } from "vitest";
import type { Estimates, Prereq, Skill } from "../../src/domain/data.js";
import { computeGap, type GapItem } from "../../src/domain/gap.js";
import { buildGraph } from "../../src/domain/graph.js";
import {
	buildPath,
	hoursPerLevel,
	ownImportance,
	type Path,
	type PathData,
	weeksFor,
} from "../../src/domain/path.js";
import type { ProfileSkill } from "../../src/domain/profile.js";
import { loadDataset } from "../../src/load-data.js";

// A slice of the real data files, with the real ids.
const skills: Skill[] = [
	{ id: 7, name: "JavaScript", parent_id: null },
	{ id: 9, name: "React.js", parent_id: 7 },
	{ id: 26, name: "TypeScript", parent_id: 7 },
	{ id: 21, name: "HTML", parent_id: null },
	{ id: 204, name: "Linux", parent_id: null },
	{ id: 13, name: "Docker", parent_id: null },
	{ id: 177, name: "DevOps", parent_id: null },
	{ id: 88, name: "Kubernetes", parent_id: 177 },
	{ id: 233, name: "Git", parent_id: null },
	{ id: 221, name: "API", parent_id: null },
	{ id: 377, name: "REST API", parent_id: 221 },
	{ id: 19, name: "Redis", parent_id: null },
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
function pathFor(
	gap: readonly GapItem[],
	d: PathData = data,
	weeklyHours = 10,
): Path {
	const result = buildPath(gap, d, weeklyHours);
	if (!result.ok) throw new Error(result.error);
	return result.path;
}

const names = (path: Path): string[] => path.steps.map((s) => s.skillName);

const perStep = <K extends "importance" | "unlocks">(path: Path, key: K) =>
	Object.fromEntries(path.steps.map((s) => [s.skillName, s[key]]));

/** The same items in an order picked by `seed`, so a failing shuffle can be repeated. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
	let state = seed;
	const random = () => {
		// mulberry32: a small pseudo-random generator with a fixed seed.
		state = (state + 0x6d2b79f5) | 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
	return items
		.map((value) => ({ key: random(), value }))
		.toSorted((a, b) => a.key - b.key)
		.map(({ value }) => value);
}

// In these tests the skill that must come first is a prerequisite, so its own
// importance (2) is below the goal's. Without the rule, the goal would go first.
describe("buildPath order", () => {
	it("puts Docker before Kubernetes, even when the gap lists Kubernetes first", () => {
		const path = pathFor([item(88, 3), item(13, 2, "prerequisite")]);

		expect(names(path)).toEqual(["Docker", "Kubernetes"]);
	});

	it("puts JavaScript before React.js, its child", () => {
		const path = pathFor([item(9, 3), item(7, 2, "prerequisite")]);

		expect(names(path)).toEqual(["JavaScript", "React.js"]);
	});

	it("follows a chain of prereq pairs", () => {
		const path = pathFor([
			item(88, 3),
			item(13, 2, "prerequisite"),
			item(204, 2, "prerequisite"),
		]);

		expect(names(path)).toEqual(["Linux", "Docker", "Kubernetes"]);
	});

	it("keeps the order through a skill that is not in the path", () => {
		// Linux -> Docker -> Kubernetes, and the user already knows Docker.
		const path = pathFor([item(88, 3), item(204, 2, "prerequisite")]);

		expect(names(path)).toEqual(["Linux", "Kubernetes"]);
	});

	it("puts React.js after both its parent and its prereq pair", () => {
		// React.js needs both JavaScript (parent) and HTML (prereq pair).
		const path = pathFor([
			item(9, 4),
			item(7, 2, "prerequisite"),
			item(21, 2, "prerequisite"),
		]);

		expect(names(path).indexOf("React.js")).toBe(2);
	});
});

describe("buildPath: steps that are ready at the same time (D11)", () => {
	it("puts a prerequisite a goal skill needs before a more important skill that unlocks nothing", () => {
		// Docker is only a prerequisite (own importance 2), but the Kubernetes goal
		// (4 + 5 = 9) needs it. TypeScript (3 + 5 = 8) unlocks nothing and is the
		// shortest step (8 h), yet Docker (16 h) and Kubernetes (60 h) come first.
		const path = pathFor([
			item(26, 3, "goal", 2),
			item(88, 4),
			item(13, 2, "prerequisite"),
		]);

		expect(names(path)).toEqual(["Docker", "Kubernetes", "TypeScript"]);
		expect(perStep(path, "importance")).toEqual({
			Docker: 9,
			Kubernetes: 9,
			TypeScript: 8,
		});
		expect(perStep(path, "unlocks")).toMatchObject({ TypeScript: [] });
	});

	it("gives a prerequisite no bonus of its own", () => {
		// JavaScript is shorter (8 h) than Git (12 h), but nothing in the path needs it.
		const path = pathFor([item(7, 2, "prerequisite", 1), item(233, 3)]);

		expect(names(path)).toEqual(["Git", "JavaScript"]);
		expect(perStep(path, "importance")).toEqual({ Git: 8, JavaScript: 2 });
	});

	it("puts the shorter step first when the importance is the same", () => {
		// Both are goals at level 3 (importance 8). Git is 12 h, Docker 24 h.
		// The gap and the names would both put Docker first.
		const path = pathFor([item(13, 3), item(233, 3)]);

		expect(names(path)).toEqual(["Git", "Docker"]);
	});

	it("puts names A to Z when the importance and hours are the same", () => {
		// Both are goals at level 3 (importance 8) and 12 h; the gap lists HTML first.
		const path = pathFor([item(21, 3), item(233, 3)]);

		expect(names(path)).toEqual(["Git", "HTML"]);
	});

	it("puts names A to Z as people read them, not capitals first", () => {
		// Both are goals at level 2 (importance 7) and 16 h. Comparing character
		// codes would put "REST API" first, because "E" comes before "e".
		const path = pathFor([item(377, 2), item(19, 2)]);

		expect(names(path)).toEqual(["Redis", "REST API"]);
	});

	it("lets a short step wait for the long step it depends on", () => {
		// Kubernetes (15 h) is the shortest, but it needs Docker (32 h).
		// Once Docker is done, Git (importance 8) beats Kubernetes (6).
		const path = pathFor([item(88, 1), item(13, 4), item(233, 3)]);

		expect(names(path)).toEqual(["Docker", "Git", "Kubernetes"]);
	});

	it("passes importance down a chain of prerequisites", () => {
		const path = pathFor([
			item(88, 3),
			item(13, 2, "prerequisite"),
			item(204, 2, "prerequisite"),
		]);

		expect(perStep(path, "importance")).toEqual({
			Linux: 8,
			Docker: 8,
			Kubernetes: 8,
		});
	});

	it("takes the highest importance of the steps that depend on it", () => {
		// JavaScript is needed by React.js (4 + 5 = 9) and TypeScript (2 + 5 = 7).
		const path = pathFor([item(9, 4), item(26, 2), item(7, 2, "prerequisite")]);

		expect(perStep(path, "importance")).toEqual({
			JavaScript: 9,
			"React.js": 9,
			TypeScript: 7,
		});
		expect(names(path)).toEqual(["JavaScript", "React.js", "TypeScript"]);
	});

	it("gives a step importance through a skill that is not in the path", () => {
		// Linux -> Docker -> Kubernetes, and the user already knows Docker.
		const path = pathFor([item(88, 3), item(204, 2, "prerequisite")]);

		expect(perStep(path, "importance")).toMatchObject({ Linux: 8 });
	});

	it("gives the same path for the gap in any order", () => {
		const gap = [
			item(21, 3),
			item(233, 3),
			item(13, 3),
			item(26, 2),
			item(9, 3),
			item(7, 2, "prerequisite"),
			item(88, 3),
			item(204, 2, "prerequisite"),
		];
		const expected = pathFor(gap);

		for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
			expect(pathFor(shuffled(gap, seed))).toEqual(expected);
		}
		expect(pathFor(gap.toReversed())).toEqual(expected);
	});
});

describe("ownImportance", () => {
	it("is the target level, plus 5 for a goal or added skill", () => {
		expect(ownImportance({ toLevel: 3, reason: "prerequisite" })).toBe(3);
		expect(ownImportance({ toLevel: 3, reason: "goal" })).toBe(8);
		expect(ownImportance({ toLevel: 2, reason: "added-by-user" })).toBe(7);
	});
});

describe("buildPath unlocks", () => {
	it("lists the steps that directly depend on each step, A to Z", () => {
		// React.js needs JavaScript (parent) and HTML (prereq pair); TypeScript needs JavaScript.
		const path = pathFor([
			item(9, 3),
			item(7, 2, "prerequisite"),
			item(21, 3),
			item(26, 3),
		]);

		expect(perStep(path, "unlocks")).toEqual({
			JavaScript: ["React.js", "TypeScript"],
			HTML: ["React.js"],
			"React.js": [],
			TypeScript: [],
		});
	});

	it("lists only the next step in a chain", () => {
		const path = pathFor([item(88, 3), item(13, 3), item(204, 3)]);

		expect(perStep(path, "unlocks")).toEqual({
			Linux: ["Docker"],
			Docker: ["Kubernetes"],
			Kubernetes: [],
		});
	});

	it("looks through a skill that is not in the path", () => {
		// The user already knows Docker, so Linux leads straight to Kubernetes.
		const path = pathFor([item(88, 1), item(204, 3)]);

		expect(perStep(path, "unlocks")).toEqual({
			Linux: ["Kubernetes"],
			Kubernetes: [],
		});
	});
});

describe("buildPath steps and totals", () => {
	it("gives each step its name, levels, hours, reason, importance and unlocks", () => {
		const path = pathFor([item(88, 3, "goal", 1)]);

		expect(path.steps).toEqual([
			{
				skillId: 88,
				skillName: "Kubernetes",
				fromLevel: 1,
				toLevel: 3,
				hours: 30,
				reason: "goal",
				importance: 8,
				unlocks: [],
			},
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
		expect(pathFor([item(13, 3)], data, 12).weeks).toBe(2);
	});

	it("gives an empty path for an empty gap", () => {
		expect(pathFor([])).toEqual({ steps: [], totalHours: 0, weeks: 0 });
	});

	it("does not change the gap it is given", () => {
		const gap = Object.freeze(
			[item(88, 3), item(13, 3)].map((g) => Object.freeze(g)),
		);

		expect(() => pathFor(gap)).not.toThrow();
		expect(gap.map((g) => g.skillId)).toEqual([88, 13]);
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
	const gapFor = (roleId: string, profileSkills: ProfileSkill[] = []) =>
		computeGap(
			{ skills: profileSkills, goal: { kind: "role", roleId }, gapChoices: [] },
			{ graph, roles: dataset.roles },
		);

	// Written apart from src/domain/path.ts: every skill that must come after
	// `from`, through children and prereq pairs anywhere in the data.
	const mustComeAfter = (from: number): Set<number> => {
		const next = (id: number) => [
			...dataset.skills.filter((s) => s.parent_id === id).map((s) => s.id),
			...dataset.prereqs.filter((p) => p.before === id).map((p) => p.after),
		];
		const found = new Set<number>();
		const stack = next(from);
		for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
			if (!found.has(id)) {
				found.add(id);
				stack.push(...next(id));
			}
		}
		return found;
	};
	const brokenRules = (path: Path): string[] => {
		const position = new Map(path.steps.map((s, i) => [s.skillId, i]));
		return path.steps.flatMap((step, i) =>
			[...mustComeAfter(step.skillId)]
				.filter((id) => (position.get(id) ?? Number.POSITIVE_INFINITY) < i)
				.map((id) => `${step.skillName} must come before skill ${id}`),
		);
	};

	const roleIds = dataset.roles.map((r) => [r.id] as const);

	it.each(roleIds)(
		"%s: no step comes before a step it depends on, for any gap order",
		(roleId) => {
			const role = dataset.roles.find((r) => r.id === roleId);
			// Knowing every other role skill leaves holes, so some rules run through skills outside the path.
			const knowsHalf = (role?.skills ?? [])
				.filter((_, i) => i % 2 === 1)
				.map((s) => ({ skillId: s.skillId, level: 5 }));

			for (const gap of [gapFor(roleId), gapFor(roleId, knowsHalf)]) {
				for (const order of [
					gap,
					gap.toReversed(),
					...[1, 2, 3].map((seed) => shuffled(gap, seed)),
				]) {
					const path = pathFor(order, real);
					expect(brokenRules(path)).toEqual([]);
					expect(path.steps).toHaveLength(gap.length);
				}
			}
		},
	);

	it.each(roleIds)(
		"%s: a shuffled gap gives exactly the same path",
		(roleId) => {
			const gap = gapFor(roleId);
			const expected = pathFor(gap, real);

			for (const seed of [11, 12, 13, 14, 15]) {
				expect(pathFor(shuffled(gap, seed), real)).toEqual(expected);
			}
		},
	);

	it("orders the TypeScript backend role core language first, with sensible unlocks", () => {
		// Knows Java 4 and Git 3; the role needs Git 3, so Git is not in the path.
		const path = pathFor(
			gapFor("backend-ts", [
				{ skillId: 56, level: 4 },
				{ skillId: 233, level: 3 },
			]),
			real,
		);

		expect(names(path)).toEqual([
			"JavaScript",
			"Node.js",
			"TypeScript",
			"API",
			"SQL",
			"Jest",
			"Nest.js",
			"PostgreSQL",
			"REST API",
			"Docker",
			"Redis",
		]);
		expect(perStep(path, "unlocks")).toEqual({
			JavaScript: ["Jest", "Node.js", "TypeScript"],
			"Node.js": ["Nest.js"],
			TypeScript: ["Nest.js"],
			API: ["REST API"],
			SQL: ["PostgreSQL"],
			Jest: [],
			"Nest.js": [],
			PostgreSQL: [],
			"REST API": [],
			Docker: [],
			Redis: [],
		});
		expect(path.totalHours).toBe(240);
	});
});
