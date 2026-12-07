import { describe, expect, it } from "vitest";
import type { Role, Skill } from "../../src/domain/data.js";
import {
	checkGapChoice,
	computeGap,
	currentLevels,
	type GapItem,
} from "../../src/domain/gap.js";
import { buildGraph } from "../../src/domain/graph.js";
import type { Profile } from "../../src/domain/profile.js";
import { loadDataset } from "../../src/load-data.js";

// A slice of skills.json with the real ids and parents.
const skills: Skill[] = [
	{ id: 7, name: "JavaScript", parent_id: null },
	{ id: 26, name: "TypeScript", parent_id: 7 },
	{ id: 33, name: "Node.js", parent_id: 7 },
	{ id: 181, name: "Angular", parent_id: 26 },
	{ id: 9, name: "React.js", parent_id: 7 },
	{ id: 113, name: "Next.js", parent_id: 33 },
	{ id: 163, name: "Nest.js", parent_id: 33 },
	{ id: 13, name: "Docker", parent_id: null },
	{ id: 177, name: "DevOps", parent_id: null },
	{ id: 88, name: "Kubernetes", parent_id: 177 },
];

const role = (id: string, list: [number, string, number][]): Role => ({
	id,
	name: id,
	skills: list.map(([skillId, skillName, level]) => ({
		skillId,
		skillName,
		level,
	})),
});

const roles: Role[] = [
	role("backend", [
		[26, "TypeScript", 4],
		[163, "Nest.js", 3],
		[13, "Docker", 2],
	]),
	// Lists a skill and its parent, like the real frontend-react role.
	role("frontend", [
		[9, "React.js", 4],
		[7, "JavaScript", 4],
		[26, "TypeScript", 3],
	]),
	role("low-parent", [
		[7, "JavaScript", 1],
		[26, "TypeScript", 3],
	]),
];

const graph = buildGraph(skills);
const data = { graph, roles };

type ProfilePart = Pick<Profile, "skills" | "goal" | "gapChoices">;

function gapFor(part: Partial<ProfilePart>): GapItem[] {
	return computeGap(
		{
			skills: [],
			goal: { kind: "role", roleId: "backend" },
			gapChoices: [],
			...part,
		},
		data,
	);
}

/** One line per item, so expectations read like the gap itself. */
const brief = (gap: GapItem[]): string[] =>
	gap.map(
		(i) => `${i.skillName} ${i.currentLevel}->${i.targetLevel} ${i.reason}`,
	);

describe("computeGap", () => {
	it("gives a user who knows nothing every goal skill and its parents", () => {
		const gap = gapFor({});

		expect(brief(gap)).toEqual([
			"JavaScript 0->2 prerequisite",
			"TypeScript 0->4 goal",
			"Node.js 0->2 prerequisite",
			"Nest.js 0->3 goal",
			"Docker 0->2 goal",
		]);
		expect(gap[0]).toEqual({
			skillId: 7,
			skillName: "JavaScript",
			currentLevel: 0,
			targetLevel: 2,
			reason: "prerequisite",
		});
	});

	it("gives an empty gap to a user who already meets the goal", () => {
		const skills = [
			{ skillId: 26, level: 4 },
			{ skillId: 163, level: 3 },
			{ skillId: 13, level: 2 },
		];

		// JavaScript counts as 3 (from TypeScript 4), Node.js as 2 (from Nest.js 3).
		expect(gapFor({ skills })).toEqual([]);
	});

	it("keeps the current level of a skill the user partly knows", () => {
		const gap = gapFor({ skills: [{ skillId: 26, level: 2 }] });

		expect(brief(gap).slice(0, 2)).toEqual([
			"JavaScript 1->2 prerequisite",
			"TypeScript 2->4 goal",
		]);
	});

	it("drops a skill once the user is above its target", () => {
		const gap = gapFor({ skills: [{ skillId: 13, level: 5 }] });

		expect(gap.map((i) => i.skillName)).not.toContain("Docker");
	});

	it("wants the chosen skills of a stack goal at level 3", () => {
		const gap = gapFor({ goal: { kind: "stack", skillIds: [88, 13] } });

		expect(brief(gap)).toEqual([
			"DevOps 0->2 prerequisite",
			"Kubernetes 0->3 goal",
			"Docker 0->3 goal",
		]);
	});

	it("wants nothing for a project goal whose skills are not chosen yet", () => {
		const gap = gapFor({
			goal: { kind: "project", description: "A chat app", skills: [] },
		});

		expect(gap).toEqual([]);
	});

	it("wants the skills of a project goal at their own levels once they are chosen (D18)", () => {
		const gap = gapFor({
			goal: {
				kind: "project",
				description: "A chat app",
				skills: [
					{ skillId: 13, level: 2 },
					{ skillId: 9, level: 4 },
				],
			},
		});

		expect(brief(gap)).toEqual([
			"Docker 0->2 goal",
			"JavaScript 0->2 prerequisite",
			"React.js 0->4 goal",
		]);
	});

	it("gives a parent wanted by several targets once", () => {
		const gap = gapFor({ goal: { kind: "stack", skillIds: [26, 33, 9] } });

		expect(gap.filter((i) => i.skillName === "JavaScript")).toHaveLength(1);
	});
});

describe("knowing a child skill counts toward its parent", () => {
	it("counts TypeScript 4 as JavaScript 3", () => {
		const levels = currentLevels([{ skillId: 26, level: 4 }], graph);

		expect(levels.get(7)).toBe(3);
		expect(
			brief(
				gapFor({
					goal: { kind: "role", roleId: "frontend" },
					skills: [{ skillId: 26, level: 4 }],
				}),
			)[0],
		).toBe("JavaScript 3->4 goal");
	});

	it("returns levels that callers cannot change", () => {
		const levels = currentLevels([{ skillId: 26, level: 4 }], graph);
		// Checked by the type checker: this line must be a type error.
		const change = () => {
			// @ts-expect-error currentLevels() returns a ReadonlyMap
			levels.set(7, 5);
		};

		expect(change).toBeTypeOf("function");
	});

	it("goes up the chain, one level less per step", () => {
		const levels = currentLevels([{ skillId: 181, level: 5 }], graph);

		expect(levels.get(181)).toBe(5);
		expect(levels.get(26)).toBe(4);
		expect(levels.get(7)).toBe(3);
	});

	it("keeps the higher of the user's own level and the counted one", () => {
		const fromChild = currentLevels(
			[
				{ skillId: 7, level: 1 },
				{ skillId: 26, level: 4 },
			],
			graph,
		);
		const own = currentLevels(
			[
				{ skillId: 7, level: 5 },
				{ skillId: 26, level: 2 },
			],
			graph,
		);

		expect(fromChild.get(7)).toBe(3);
		expect(own.get(7)).toBe(5);
	});

	it("uses the best child when the user knows several", () => {
		const levels = currentLevels(
			[
				{ skillId: 26, level: 2 },
				{ skillId: 33, level: 4 },
			],
			graph,
		);

		expect(levels.get(7)).toBe(3);
	});

	it("gives a parent nothing from a level-1 child", () => {
		const levels = currentLevels([{ skillId: 26, level: 1 }], graph);

		expect(levels.has(7)).toBe(false);
	});

	it("matches custom names to graph skills, aliases included", () => {
		const levels = currentLevels(
			[
				{ customName: "ts", level: 4 },
				{ customName: "Deno", level: 3 },
			],
			graph,
		);

		expect([...levels]).toEqual([
			[26, 4],
			[7, 3],
		]);
	});
});

describe("a skill wanted for more than one reason", () => {
	it("keeps the goal reason and the higher level, and comes before its children", () => {
		const gap = gapFor({ goal: { kind: "role", roleId: "frontend" } });

		expect(brief(gap)).toEqual([
			"JavaScript 0->4 goal",
			"React.js 0->4 goal",
			"TypeScript 0->3 goal",
		]);
	});

	it("takes the prerequisite level when the role asks for less", () => {
		const gap = gapFor({ goal: { kind: "role", roleId: "low-parent" } });

		expect(brief(gap)).toEqual([
			"JavaScript 0->2 goal",
			"TypeScript 0->3 goal",
		]);
	});
});

describe("skills the user added or removed", () => {
	it("adds a skill with its parents as prerequisites", () => {
		const gap = gapFor({
			goal: { kind: "stack", skillIds: [13] },
			gapChoices: [{ choice: "add", skillId: 113, targetLevel: 3 }],
		});

		expect(brief(gap)).toEqual([
			"Docker 0->3 goal",
			"JavaScript 0->2 prerequisite",
			"Node.js 0->2 prerequisite",
			"Next.js 0->3 added-by-user",
		]);
	});

	it("keeps the goal reason for an added goal skill, with the higher level", () => {
		const gap = gapFor({
			gapChoices: [
				{ choice: "add", skillId: 26, targetLevel: 5 },
				{ choice: "add", skillId: 163, targetLevel: 2 },
			],
		});

		expect(brief(gap)).toContain("TypeScript 0->5 goal");
		expect(brief(gap)).toContain("Nest.js 0->3 goal");
	});

	it("marks an added prerequisite as added and raises its level", () => {
		const gap = gapFor({
			gapChoices: [{ choice: "add", skillId: 7, targetLevel: 4 }],
		});

		expect(brief(gap)[0]).toBe("JavaScript 0->4 added-by-user");
	});

	it("leaves out an added skill the user already knows well enough", () => {
		const gap = gapFor({
			goal: { kind: "stack", skillIds: [13] },
			skills: [{ skillId: 26, level: 4 }],
			gapChoices: [{ choice: "add", skillId: 26, targetLevel: 3 }],
		});

		expect(brief(gap)).toEqual(["Docker 0->3 goal"]);
	});

	it("drops a removed goal skill and the prerequisites only it needed", () => {
		const gap = gapFor({ gapChoices: [{ choice: "remove", skillId: 163 }] });

		// Node.js goes with Nest.js; JavaScript stays because TypeScript needs it.
		expect(brief(gap)).toEqual([
			"JavaScript 0->2 prerequisite",
			"TypeScript 0->4 goal",
			"Docker 0->2 goal",
		]);
	});

	it("drops only the removed skill when it is a prerequisite", () => {
		const gap = gapFor({ gapChoices: [{ choice: "remove", skillId: 7 }] });

		expect(gap.map((i) => i.skillName)).toEqual([
			"TypeScript",
			"Node.js",
			"Nest.js",
			"Docker",
		]);
	});

	it("keeps a removed skill out when the goal changes", () => {
		const gap = gapFor({
			goal: { kind: "stack", skillIds: [13, 88] },
			gapChoices: [{ choice: "remove", skillId: 13 }],
		});

		expect(gap.map((i) => i.skillName)).toEqual(["DevOps", "Kubernetes"]);
	});

	it("changes nothing when a removed skill was not in the gap", () => {
		const gap = gapFor({ gapChoices: [{ choice: "remove", skillId: 88 }] });

		expect(gap).toEqual(gapFor({}));
	});
});

describe("checkGapChoice (D28)", () => {
	// Angular 5 gives TypeScript 4 and JavaScript 3.
	const profile = { skills: [{ skillId: 181, level: 5 }] };

	it("allows adding a skill above the level the user has, and removing any known skill", () => {
		const choices = [
			{ choice: "add", skillId: 26, targetLevel: 5 },
			{ choice: "add", skillId: 13, targetLevel: 1 },
			{ choice: "remove", skillId: 181 },
		] as const;

		for (const choice of choices) {
			expect(checkGapChoice(profile, choice, graph)).toEqual({ ok: true });
		}
	});

	it("refuses adding a skill the user already has at that level, also through a child skill", () => {
		expect(
			checkGapChoice(
				profile,
				{ choice: "add", skillId: 26, targetLevel: 4 },
				graph,
			),
		).toEqual({
			ok: false,
			reason:
				"you already have TypeScript at level 4, which meets target level 4",
		});
	});

	it("refuses a skill that is not in the graph", () => {
		for (const choice of [
			{ choice: "add", skillId: 999, targetLevel: 3 },
			{ choice: "remove", skillId: 999 },
		] as const) {
			expect(checkGapChoice(profile, choice, graph)).toEqual({
				ok: false,
				reason: "skill 999 does not exist",
			});
		}
	});
});

describe("data the gap cannot use", () => {
	it("throws for a role that is not in roles.json", () => {
		expect(() => gapFor({ goal: { kind: "role", roleId: "chef" } })).toThrow(
			'role "chef" is not in roles.json',
		);
	});

	it("throws for a skill that is not in skills.json", () => {
		expect(() => gapFor({ goal: { kind: "stack", skillIds: [9999] } })).toThrow(
			"skill 9999 is not in skills.json",
		);
	});
});

describe("with the real data files", () => {
	const dataset = loadDataset();
	const real = { graph: buildGraph(dataset.skills), roles: dataset.roles };

	it.each(dataset.roles.map((r) => [r.id, r] as const))(
		"%s: a user who knows nothing gets every role skill, with parents first",
		(_id, role) => {
			const gap = computeGap(
				{ skills: [], goal: { kind: "role", roleId: role.id }, gapChoices: [] },
				real,
			);
			const position = new Map(gap.map((item, i) => [item.skillId, i]));

			for (const s of role.skills) {
				expect(gap[position.get(s.skillId) ?? -1]).toMatchObject({
					currentLevel: 0,
					targetLevel: s.level,
					reason: "goal",
				});
			}
			for (const item of gap) {
				for (const parent of real.graph.ancestors(item.skillId)) {
					expect(position.get(parent.id)).toBeLessThan(
						position.get(item.skillId) ?? -1,
					);
				}
			}
			expect(new Set(gap.map((i) => i.skillId)).size).toBe(gap.length);
		},
	);
});
