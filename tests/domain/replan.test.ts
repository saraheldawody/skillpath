import { describe, expect, it } from "vitest";
import { buildGraph } from "../../src/domain/graph.js";
import type { PathStep, StepStatus } from "../../src/domain/path.js";
import { carryProgress } from "../../src/domain/replan.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const data = {
	graph: buildGraph(dataset.skills),
	estimates: dataset.estimates,
};

// Real ids: Git 233, Docker 13, Node.js 33, JavaScript 7, TypeScript 26,
// Linux 204. Each takes 8 hours a level.
const old = (skillId: number, toLevel: number, status: StepStatus) => ({
	skillId,
	toLevel,
	status,
});

const step = (
	skillId: number,
	skillName: string,
	fromLevel: number,
	toLevel: number,
): PathStep & { skillName: string } => ({
	skillId,
	skillName,
	fromLevel,
	toLevel,
	hours: (toLevel - fromLevel) * 8,
	reason: "goal",
});

describe("carryProgress (D26)", () => {
	const oldSteps = [
		old(7, 2, "skipped"),
		old(33, 4, "done"),
		old(26, 4, "todo"),
		old(233, 3, "done"),
		old(13, 2, "done"),
	];
	const newSteps = [
		step(204, "Linux", 0, 4),
		step(13, "Docker", 0, 4),
		step(233, "Git", 0, 3),
		step(26, "TypeScript", 0, 4),
		step(7, "JavaScript", 0, 2),
	];
	const { steps, diff } = carryProgress(oldSteps, newSteps, data);

	it("keeps a step in progress in progress, and lists it as kept (D40)", () => {
		const carried = carryProgress(
			[old(26, 4, "in-progress"), old(13, 2, "done")],
			[step(26, "TypeScript", 0, 4), step(13, "Docker", 0, 4)],
			data,
		);

		expect(carried.steps[0]).toEqual({
			...step(26, "TypeScript", 0, 4),
			status: "in-progress",
		});
		expect(carried.diff.kept.map((item) => item.skillName)).toEqual([
			"TypeScript",
			"Docker",
		]);
	});

	it("lists a removed step in progress with its status (D40)", () => {
		const carried = carryProgress([old(26, 4, "in-progress")], [], data);

		expect(carried.diff.removed).toEqual([
			{ skillId: 26, skillName: "TypeScript", status: "in-progress" },
		]);
	});

	it("keeps a done step done when it reached the new target", () => {
		expect(steps[2]).toEqual({ ...step(233, "Git", 0, 3), status: "done" });
	});

	it("starts a done step whose target went up where the work ended, with the hours left", () => {
		expect(steps[1]).toEqual({
			...step(13, "Docker", 0, 4),
			fromLevel: 2,
			hours: 16,
			status: "todo",
		});
	});

	it("starts new, todo and skipped steps as todo, and keeps the new order", () => {
		expect(steps.map((s) => [s.skillName, s.status])).toEqual([
			["Linux", "todo"],
			["Docker", "todo"],
			["Git", "done"],
			["TypeScript", "todo"],
			["JavaScript", "todo"],
		]);
	});

	it("puts each skill in exactly one list of the diff", () => {
		const names = (items: { skillName: string }[]) =>
			items.map((i) => i.skillName);

		expect(names(diff.added)).toEqual(["Linux"]);
		expect(names(diff.keptDone)).toEqual(["Git"]);
		expect(names(diff.kept)).toEqual(["Docker", "TypeScript", "JavaScript"]);
		expect(diff.removed).toEqual([
			{ skillId: 33, skillName: "Node.js", status: "done" },
		]);
	});

	it("keeps a done step done when the new target is lower", () => {
		const carried = carryProgress(
			[old(13, 4, "done")],
			[step(13, "Docker", 0, 2)],
			data,
		);

		expect(carried.steps[0]?.status).toBe("done");
		expect(carried.diff.keptDone).toEqual([
			{ skillId: 13, skillName: "Docker" },
		]);
	});

	it("leaves a step as built when it already starts above the done work", () => {
		const carried = carryProgress(
			[old(13, 2, "done")],
			[step(13, "Docker", 3, 4)],
			data,
		);

		expect(carried.steps[0]).toEqual({
			...step(13, "Docker", 3, 4),
			status: "todo",
		});
	});

	it("adds every step when there is no old path", () => {
		const carried = carryProgress([], newSteps, data);

		expect(carried.steps.every((s) => s.status === "todo")).toBe(true);
		expect(carried.diff).toEqual({
			added: newSteps.map(({ skillId, skillName }) => ({ skillId, skillName })),
			removed: [],
			kept: [],
			keptDone: [],
		});
	});
});
