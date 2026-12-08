import { describe, expect, it } from "vitest";
import type { SavedPath } from "../../src/domain/path.js";
import {
	isOpen,
	markDone,
	markInProgress,
	markSkipped,
	markStatus,
	markTodo,
	nextStep,
	summary,
} from "../../src/domain/progress.js";
import { dataset, deepFreeze, graph, savedPathFor } from "./saved-path.js";

// Kubernetes 88 (under DevOps) and Docker 13: DevOps 16 h, Docker 24 h,
// Kubernetes 45 h. Kubernetes needs DevOps (its parent) and Docker (a prereq pair).
const path = savedPathFor({ kind: "stack", skillIds: [88, 13] });

const names = (p: SavedPath) =>
	p.steps.map((s) => graph.getSkill(s.skillId)?.name);
const statuses = (p: SavedPath | undefined) => p?.steps.map((s) => s.status);
const nameOf = (step: { skillId: number } | undefined) =>
	step === undefined ? undefined : graph.getSkill(step.skillId)?.name;

/** Applies marks in order, failing if a position does not exist. */
function apply(
	start: SavedPath,
	...marks: [typeof markDone | typeof markSkipped, number][]
): SavedPath {
	return marks.reduce((p, [mark, position]) => {
		const next = mark(p, position);
		if (next === undefined) throw new Error(`no step ${position}`);
		return next;
	}, start);
}

it("uses a path in prerequisite order: DevOps, Docker, Kubernetes", () => {
	expect(names(path)).toEqual(["DevOps", "Docker", "Kubernetes"]);
});

describe("markDone and markSkipped (D25)", () => {
	it("return a new path with the step changed, and leave the old one as it was", () => {
		const frozen = deepFreeze(structuredClone(path));

		const done = markDone(frozen, 2);
		const skipped = markSkipped(frozen, 3);

		expect(statuses(done)).toEqual(["todo", "done", "todo"]);
		expect(statuses(skipped)).toEqual(["todo", "todo", "skipped"]);
		expect(frozen).toEqual(path);
		expect(done).not.toBe(frozen);
		expect(done?.steps).not.toBe(frozen.steps);
	});

	it("change only the status", () => {
		const withTip: SavedPath = {
			...path,
			steps: path.steps.map((s) =>
				s.position === 2
					? {
							...s,
							hours: 12,
							tip: { action: "shorten", reason: "r", plannedHours: 24 },
						}
					: s,
			),
		};

		expect(markDone(withTip, 2)).toEqual({
			...withTip,
			steps: withTip.steps.map((s) =>
				s.position === 2 ? { ...s, status: "done" } : s,
			),
		});
	});

	it("give undefined for a position the path does not have", () => {
		expect(markDone(path, 0)).toBeUndefined();
		expect(markSkipped(path, 4)).toBeUndefined();
	});

	it("allow any order, a repeat, and a switch between done and skipped", () => {
		expect(statuses(apply(path, [markDone, 3]))).toEqual([
			"todo",
			"todo",
			"done",
		]);
		expect(apply(path, [markDone, 1], [markDone, 1])).toEqual(
			apply(path, [markDone, 1]),
		);
		expect(statuses(apply(path, [markDone, 1], [markSkipped, 1]))).toEqual([
			"skipped",
			"todo",
			"todo",
		]);
		expect(statuses(apply(path, [markSkipped, 1], [markDone, 1]))).toEqual([
			"done",
			"todo",
			"todo",
		]);
	});
});

describe("markTodo (D37)", () => {
	it("sets a done or skipped step back to todo, and leaves the old path as it was", () => {
		const marked = apply(path, [markDone, 1], [markSkipped, 2]);
		const frozen = deepFreeze(structuredClone(marked));

		expect(statuses(markTodo(frozen, 1))).toEqual(["todo", "skipped", "todo"]);
		expect(statuses(markTodo(frozen, 2))).toEqual(["done", "todo", "todo"]);
		expect(frozen).toEqual(marked);
	});

	it("gives undefined for a position the path does not have", () => {
		expect(markTodo(path, 4)).toBeUndefined();
	});
});

describe("markInProgress and markStatus (D40)", () => {
	it("start a step, or set any status, and leave the old path as it was", () => {
		const frozen = deepFreeze(structuredClone(path));

		expect(statuses(markInProgress(frozen, 2))).toEqual([
			"todo",
			"in-progress",
			"todo",
		]);
		expect(statuses(markStatus(frozen, 3, "done"))).toEqual([
			"todo",
			"todo",
			"done",
		]);
		expect(frozen).toEqual(path);
	});

	it("give undefined for a position the path does not have", () => {
		expect(markInProgress(path, 4)).toBeUndefined();
		expect(markStatus(path, 0, "todo")).toBeUndefined();
	});
});

describe("isOpen (D40)", () => {
	it("is true for a step to do or in progress, and false for done or skipped", () => {
		expect(
			(["todo", "in-progress", "done", "skipped"] as const).map(isOpen),
		).toEqual([true, true, false, false]);
	});
});

describe("nextStep", () => {
	it("gives a step in progress as the next one, and moves past it once done (D40)", () => {
		const started = apply(path, [markDone, 1], [markInProgress, 2]);

		expect(nameOf(nextStep(started))).toBe("Docker");
		expect(nameOf(nextStep(apply(started, [markDone, 2])))).toBe("Kubernetes");
		// A later step in progress does not jump the queue.
		expect(nameOf(nextStep(apply(path, [markInProgress, 3])))).toBe("DevOps");
	});

	it("moves forward as steps are done or skipped, and is undefined at the end", () => {
		expect(nameOf(nextStep(path))).toBe("DevOps");
		const devopsDone = apply(path, [markDone, 1]);
		expect(nameOf(nextStep(devopsDone))).toBe("Docker");
		const dockerSkipped = apply(devopsDone, [markSkipped, 2]);
		expect(nameOf(nextStep(dockerSkipped))).toBe("Kubernetes");
		expect(nextStep(apply(dockerSkipped, [markDone, 3]))).toBeUndefined();
	});

	it("never gives a step before its prerequisite is done, even when later steps are done first", () => {
		// Kubernetes done out of order: its prerequisites stay next, one by one.
		const kubernetesFirst = apply(path, [markDone, 3]);
		expect(nameOf(nextStep(kubernetesFirst))).toBe("DevOps");
		expect(nameOf(nextStep(apply(kubernetesFirst, [markDone, 1])))).toBe(
			"Docker",
		);
	});

	it("gives a step only once every prerequisite skill in the path is done or skipped, along a whole role path", () => {
		let current = savedPathFor({ kind: "role", roleId: "devops" });
		const finished = new Set<number>();
		const prereqsOf = (skillId: number) => [
			...graph.ancestors(skillId).map((s) => s.id),
			...dataset.prereqs
				.filter((p) => p.after === skillId)
				.map((p) => p.before),
		];
		const inPath = new Set(current.steps.map((s) => s.skillId));

		for (let step = nextStep(current); step; step = nextStep(current)) {
			const waiting = prereqsOf(step.skillId).filter(
				(id) => inPath.has(id) && !finished.has(id),
			);
			expect(waiting, nameOf(step)).toEqual([]);
			finished.add(step.skillId);
			current = apply(current, [markDone, step.position]);
		}
		expect(finished.size).toBe(current.steps.length);
	});

	it("goes by position, whatever order the steps are listed in", () => {
		const reversed = { ...path, steps: path.steps.toReversed() };

		expect(nextStep(reversed)?.position).toBe(1);
	});
});

describe("summary (D25)", () => {
	it("counts hours: done out of not skipped, hours left, weeks left rounded up, and skipped out of all", () => {
		expect(summary(path)).toEqual({
			percentDone: 0,
			hoursLeft: 85,
			weeksLeft: 9,
			hoursSkipped: 0,
			percentSkipped: 0,
		});
		// 16 of 85 hours = 18.8%.
		expect(summary(apply(path, [markDone, 1]))).toEqual({
			percentDone: 18,
			hoursLeft: 69,
			weeksLeft: 7,
			hoursSkipped: 0,
			percentSkipped: 0,
		});
		// Docker skipped: 16 of 61 hours = 26.2% done; 24 of 85 hours = 28.2% skipped.
		expect(summary(apply(path, [markDone, 1], [markSkipped, 2]))).toEqual({
			percentDone: 26,
			hoursLeft: 45,
			weeksLeft: 5,
			hoursSkipped: 24,
			percentSkipped: 28,
		});
	});

	it("rounds down, so 100% means nothing is left", () => {
		const step = {
			skillId: 13,
			fromLevel: 0,
			toLevel: 3,
			reason: "goal",
			tip: null,
		} as const;
		const almost: SavedPath = {
			...path,
			steps: [
				{ ...step, position: 1, hours: 199, status: "done" },
				{ ...step, skillId: 88, position: 2, hours: 1, status: "todo" },
			],
		};

		expect(summary(almost)).toEqual({
			percentDone: 99,
			hoursLeft: 1,
			weeksLeft: 1,
			hoursSkipped: 0,
			percentSkipped: 0,
		});
		// 199 of 200 hours skipped is 99.5%: still 99, as one step is not skipped.
		const skipped = (s: SavedPath["steps"][number]) =>
			s.position === 1 ? { ...s, status: "skipped" as const } : s;
		expect(summary({ ...almost, steps: almost.steps.map(skipped) })).toEqual({
			percentDone: 0,
			hoursLeft: 1,
			weeksLeft: 1,
			hoursSkipped: 199,
			percentSkipped: 99,
		});
	});

	it("is 100% with nothing left when every step is done or skipped, or there are no steps", () => {
		const finished = {
			percentDone: 100,
			hoursLeft: 0,
			weeksLeft: 0,
			hoursSkipped: 0,
			percentSkipped: 0,
		};

		expect(
			summary(apply(path, [markDone, 1], [markDone, 2], [markDone, 3])),
		).toEqual(finished);
		expect(
			summary(
				apply(path, [markSkipped, 1], [markSkipped, 2], [markSkipped, 3]),
			),
		).toEqual({ ...finished, hoursSkipped: 85, percentSkipped: 100 });
		expect(summary({ ...path, steps: [] })).toEqual(finished);
	});

	it("counts a step in progress as left, not done (D40)", () => {
		expect(summary(apply(path, [markDone, 1], [markInProgress, 2]))).toEqual(
			summary(apply(path, [markDone, 1])),
		);
		expect(summary(apply(path, [markInProgress, 1])).hoursLeft).toBe(85);
	});

	it("uses the weekly hours saved with the path", () => {
		expect(summary({ ...path, weeklyHours: 40 }).weeksLeft).toBe(3);
	});
});
