import { describe, expect, it } from "vitest";
import type { Task } from "../../src/domain/data.js";
import type { SavedPath } from "../../src/domain/path.js";
import {
	markDone,
	markInProgress,
	markSkipped,
} from "../../src/domain/progress.js";
import {
	changeTask,
	currentLevel,
	stepForTask,
	stepTasks,
	taskStatus,
	taskSummary,
	tasksForStep,
} from "../../src/domain/tasks.js";
import { dataset, deepFreeze, savedPathFor } from "./saved-path.js";

/** A Docker task with the given levels; its id says them. */
function task(requiredLevel: number, unlocksLevel: number, tag = ""): Task {
	return {
		id: `docker-${requiredLevel}-${unlocksLevel}${tag}`,
		skillId: 13,
		skillName: "Docker",
		requiredLevel,
		unlocksLevel,
		description: "Do one thing.",
	};
}

const step = (fromLevel: number, toLevel: number) => ({
	skillId: 13,
	fromLevel,
	toLevel,
});
const ids = (tasks: readonly Task[]) => tasks.map((t) => t.id);
const done = (...tasks: Task[]) => new Set(tasks.map((t) => t.id));

const a12 = task(1, 2, "a");
const b12 = task(1, 2, "b");
const t23 = task(2, 3);
const t34 = task(3, 4);
const t45 = task(4, 5);
const docker = [a12, b12, t23, t34, t45];

// The real data: DevOps 0 -> 2 at position 1, Docker 0 -> 3 at 2, Kubernetes 0 -> 3 at 3.
const path = savedPathFor({ kind: "stack", skillIds: [88, 13] });
const real = (id: string): Task => {
	const found = dataset.tasks.find((t) => t.id === id);
	if (found === undefined) throw new Error(`no task ${id}`);
	return found;
};
const dockerIds = [
	"docker-run-official-image",
	"docker-write-dockerfile",
	"docker-compose-app-and-db",
	"docker-persist-with-volume",
];
const statusAt = (p: SavedPath, position: number) =>
	p.steps.find((s) => s.position === position)?.status;

describe("tasksForStep", () => {
	it("keeps a task that spans the step's fromLevel", () => {
		const spans = task(1, 3);

		expect(ids(tasksForStep(step(2, 4), [spans]))).toEqual([spans.id]);
	});

	it("drops a task fully below fromLevel or above toLevel", () => {
		expect(ids(tasksForStep(step(2, 4), docker))).toEqual([t23.id, t34.id]);
		expect(ids(tasksForStep(step(1, 3), docker))).toEqual([
			a12.id,
			b12.id,
			t23.id,
		]);
	});

	it("drops the tasks of other skills", () => {
		const kubernetes = { ...a12, id: "kubernetes-1-2", skillId: 88 };

		expect(ids(tasksForStep(step(1, 2), [kubernetes, a12]))).toEqual([a12.id]);
	});

	it("sorts by required level, then unlocked level, then id", () => {
		// Ids in the opposite order to the levels, so each sort key shows.
		const named = (t: Task, id: string): Task => ({ ...t, id });
		const d = named(task(2, 3), "docker-a");
		const c = named(task(1, 3), "docker-b");
		const a = named(task(1, 2), "docker-c");
		const b = named(task(1, 2), "docker-d");

		expect(ids(tasksForStep(step(0, 5), [d, b, c, a]))).toEqual([
			"docker-c",
			"docker-d",
			"docker-b",
			"docker-a",
		]);
	});

	it("gives the real Docker step 0 -> 3 its four tasks for levels 1 to 3", () => {
		const docker03 = path.steps[1];
		if (docker03 === undefined) throw new Error("no Docker step");

		expect(ids(tasksForStep(docker03, dataset.tasks))).toEqual(dockerIds);
	});
});

describe("currentLevel", () => {
	it("climbs to a level only when every task up to that level is done", () => {
		const s = step(1, 3);

		expect(currentLevel(s, docker, done())).toBe(1);
		expect(currentLevel(s, docker, done(a12))).toBe(1);
		expect(currentLevel(s, docker, done(a12, t23))).toBe(1);
		expect(currentLevel(s, docker, done(a12, b12))).toBe(2);
		expect(currentLevel(s, docker, done(a12, b12, t23))).toBe(3);
	});

	it("reaches a level no task unlocks without anything done", () => {
		// No task unlocks level 1, so a step from 0 starts its tasks at level 1.
		expect(currentLevel(step(0, 3), docker, done())).toBe(1);
	});

	it("stops at the step's toLevel", () => {
		expect(currentLevel(step(1, 3), docker, new Set(ids(docker)))).toBe(3);
	});

	it("stays at fromLevel for a step with no tasks", () => {
		expect(currentLevel(step(0, 3), [], done())).toBe(0);
		expect(currentLevel(step(1, 2), [t34, t45], done(t34, t45))).toBe(1);
	});
});

describe("taskStatus", () => {
	it("is locked when the task needs a level above the user's", () => {
		expect(taskStatus(t23, 1, done())).toBe("locked");
	});

	it("is available from the level the task needs", () => {
		expect(taskStatus(t23, 2, done())).toBe("available");
		expect(taskStatus(t23, 3, done())).toBe("available");
	});

	it("is done when done, even above the user's level", () => {
		expect(taskStatus(t23, 2, done(t23))).toBe("done");
		expect(taskStatus(t23, 1, done(t23))).toBe("done");
	});
});

describe("taskSummary", () => {
	it("counts the step's done tasks, with a whole percent rounded down", () => {
		const s = step(1, 3);

		expect(taskSummary(s, docker, done())).toEqual({
			done: 0,
			total: 3,
			percent: 0,
			currentLevel: 1,
		});
		expect(taskSummary(s, docker, done(a12))).toMatchObject({ percent: 33 });
		expect(taskSummary(s, docker, done(a12, b12))).toEqual({
			done: 2,
			total: 3,
			percent: 66,
			currentLevel: 2,
		});
		expect(taskSummary(s, docker, done(a12, b12, t23))).toMatchObject({
			percent: 100,
			currentLevel: 3,
		});
	});

	it("gives percent null and the step's fromLevel with no tasks", () => {
		expect(taskSummary(step(0, 3), [], done())).toEqual({
			done: 0,
			total: 0,
			percent: null,
			currentLevel: 0,
		});
	});

	it("does not count done tasks of other steps", () => {
		expect(taskSummary(step(1, 2), docker, done(t34, t45))).toEqual({
			done: 0,
			total: 2,
			percent: 0,
			currentLevel: 1,
		});
	});
});

describe("stepTasks", () => {
	it("lists the step's tasks in order with their statuses", () => {
		const list = stepTasks(step(1, 3), docker, done(a12));

		expect(list.map((t) => [t.id, t.status])).toEqual([
			[a12.id, "done"],
			[b12.id, "available"],
			[t23.id, "locked"],
		]);
		expect(list[0]).toMatchObject({ requiredLevel: 1, unlocksLevel: 2 });
	});
});

describe("stepForTask", () => {
	it("finds the step whose task list has the task", () => {
		expect(stepForTask(path.steps, real("docker-write-dockerfile"))).toBe(
			path.steps[1],
		);
	});

	it("finds no step for a skill not on the path, or a level past its step", () => {
		expect(stepForTask(path.steps, real("linux-manage-service"))).toBe(
			undefined,
		);
		expect(stepForTask(path.steps, real("docker-multi-stage-build"))).toBe(
			undefined,
		);
	});
});

describe("changeTask", () => {
	const check = (
		p: SavedPath,
		id: string,
		doneIds: ReadonlySet<string>,
		isDone = true,
	) => changeTask(p, real(id), dataset.tasks, doneIds, isDone);
	const allDocker = new Set(dockerIds);
	const allButLast = new Set(dockerIds.slice(0, 3));

	it("checks an available task, which starts a to-do step (D40)", () => {
		const result = check(path, "docker-write-dockerfile", new Set());

		expect(result).toEqual({
			ok: true,
			path: markInProgress(path, 2),
			position: 2,
			doneIds: new Set(["docker-write-dockerfile"]),
		});
	});

	it("keeps a step in progress when a task is checked, or its last checked task unchecked (D40)", () => {
		const started = markInProgress(path, 2);
		if (started === undefined) throw new Error("no step 2");
		const one = new Set(["docker-write-dockerfile"]);

		const checked = check(started, "docker-run-official-image", one);
		const unchecked = check(started, "docker-write-dockerfile", one, false);

		expect(checked.ok && checked.path).toEqual(started);
		expect(unchecked.ok && unchecked.path).toEqual(started);
	});

	it("starts no skipped step when a task that is not its last is checked (D40)", () => {
		const skipped = markSkipped(path, 2);
		if (skipped === undefined) throw new Error("no step 2");

		const result = check(skipped, "docker-write-dockerfile", new Set());

		expect(result.ok && statusAt(result.path, 2)).toBe("skipped");
	});

	it("refuses to check a locked task, with the level it needs", () => {
		const result = check(path, "docker-compose-app-and-db", new Set());

		expect(result).toEqual({
			ok: false,
			kind: "locked",
			reason:
				"This task needs Docker level 2, and you are at level 1. Finish the tasks before it first.",
		});
	});

	it("refuses a task that is not part of any step of the path", () => {
		expect(check(path, "linux-manage-service", new Set())).toEqual({
			ok: false,
			kind: "no-step",
			reason: "task linux-manage-service is not part of any step of this path",
		});
		expect(check(path, "docker-multi-stage-build", new Set())).toMatchObject({
			ok: false,
			kind: "no-step",
		});
	});

	it("marks the step done when its last task is checked", () => {
		const result = check(path, "docker-persist-with-volume", allButLast);
		if (!result.ok) throw new Error(result.reason);

		expect(result.path).toEqual(markDone(path, 2));
		expect(result.doneIds).toEqual(allDocker);
	});

	it("sets a done step back to in progress when one of its tasks is unchecked and others stay (D40)", () => {
		const finished = markDone(path, 2);
		if (finished === undefined) throw new Error("no step 2");

		const result = check(
			finished,
			"docker-run-official-image",
			allDocker,
			false,
		);
		if (!result.ok) throw new Error(result.reason);

		expect(result.path.steps.map((s) => s.status)).toEqual([
			"todo",
			"in-progress",
			"todo",
		]);
		expect(result.doneIds.has("docker-run-official-image")).toBe(false);
	});

	it("sets a done step back to todo when its only checked task is unchecked (D40)", () => {
		const byHand = markDone(path, 2);
		if (byHand === undefined) throw new Error("no step 2");

		const result = check(
			byHand,
			"docker-write-dockerfile",
			new Set(["docker-write-dockerfile"]),
			false,
		);

		expect(result.ok && statusAt(result.path, 2)).toBe("todo");
	});

	it("allows unchecking a done task even when it would now be locked", () => {
		// Unchecking a level 1 task drops the level, but a done level 2 task can still be unchecked.
		const doneIds = new Set([
			...dockerIds.slice(0, 2),
			"docker-compose-app-and-db",
		]);
		const result = check(path, "docker-compose-app-and-db", doneIds, false);

		expect(result.ok).toBe(true);
	});

	it("changes nothing when a task is set to what it already is", () => {
		const doneIds = new Set(["docker-write-dockerfile"]);

		expect(check(path, "docker-write-dockerfile", doneIds)).toEqual({
			ok: true,
			path,
			position: 2,
			doneIds,
		});
		expect(check(path, "docker-run-official-image", doneIds, false)).toEqual({
			ok: true,
			path,
			position: 2,
			doneIds,
		});
	});

	it("does not mark a step done again when a done task is set to done again", () => {
		const skipped = markSkipped(path, 2);
		if (skipped === undefined) throw new Error("no step 2");

		const result = check(skipped, "docker-write-dockerfile", allDocker);

		expect(result.ok && statusAt(result.path, 2)).toBe("skipped");
	});

	it("keeps a step marked done by hand done, and its tasks as they were", () => {
		const byHand = markDone(path, 2);
		if (byHand === undefined) throw new Error("no step 2");
		const one = new Set(["docker-write-dockerfile"]);
		const docker03 = byHand.steps[1];
		if (docker03 === undefined) throw new Error("no Docker step");

		expect(taskSummary(docker03, dataset.tasks, one)).toMatchObject({
			done: 1,
			total: 4,
			percent: 25,
		});
		const checked = check(byHand, "docker-run-official-image", one);
		const unchanged = check(byHand, "docker-compose-app-and-db", one, false);

		expect(checked.ok && statusAt(checked.path, 2)).toBe("done");
		expect(unchanged.ok && statusAt(unchanged.path, 2)).toBe("done");
	});

	it("marks a skipped step done when its last task is checked, and keeps it skipped on uncheck", () => {
		const skipped = markSkipped(path, 2);
		if (skipped === undefined) throw new Error("no step 2");

		const finished = check(skipped, "docker-persist-with-volume", allButLast);
		const unchecked = check(
			skipped,
			"docker-run-official-image",
			allDocker,
			false,
		);

		expect(finished.ok && statusAt(finished.path, 2)).toBe("done");
		expect(unchecked.ok && statusAt(unchecked.path, 2)).toBe("skipped");
	});

	it("never changes the path, the tasks or the done ids it is given", () => {
		const frozenPath = deepFreeze(structuredClone(path));
		const frozenTasks = deepFreeze(structuredClone(dataset.tasks));
		const doneIds = new Set(allButLast);
		const last = frozenTasks.find((t) => t.id === "docker-persist-with-volume");
		if (last === undefined) throw new Error("no task");

		const result = changeTask(frozenPath, last, frozenTasks, doneIds, true);

		expect(result.ok && statusAt(result.path, 2)).toBe("done");
		expect(statusAt(frozenPath, 2)).toBe("todo");
		expect(doneIds).toEqual(allButLast);
		expect(result.ok && result.doneIds).not.toBe(doneIds);
	});
});
