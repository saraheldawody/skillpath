import type { Task } from "./data.js";
import type { SavedPath } from "./path.js";
import { markDone, markInProgress, markTodo } from "./progress.js";

// Tasks per skill (D37): small actions that raise the user's level inside a
// path step. A profile's progress is the set of its done task ids, kept
// apart from the path, so it survives a replan. These functions never change
// what they are given.

/** The part of a step that picks its tasks. */
type StepRange = Readonly<{
	skillId: number;
	fromLevel: number;
	toLevel: number;
}>;

/** Where a task stands for the user. The API checks statuses against the same list. */
export const taskStatuses = ["done", "available", "locked"] as const;

export type TaskStatus = (typeof taskStatuses)[number];

/** A task with where it stands, as a step's task list shows it. */
export type StepTask = Task & { readonly status: TaskStatus };

export type TaskSummary = Readonly<{
	done: number;
	total: number;
	/** Done out of total, rounded down, so 100 only when every task is done; null with no tasks. */
	percent: number | null;
	currentLevel: number;
}>;

/** True when the task is the step's skill and its level range overlaps the step's. */
function belongsTo(task: Task, step: StepRange): boolean {
	return (
		task.skillId === step.skillId &&
		task.unlocksLevel > step.fromLevel &&
		task.requiredLevel < step.toLevel
	);
}

/**
 * The tasks of the step's skill whose level range overlaps the step's: each
 * unlocks a level above the step's start and needs one below its end. Sorted
 * by required level, then unlocked level, then id.
 */
export function tasksForStep(
	step: StepRange,
	allTasks: readonly Task[],
): readonly Task[] {
	return allTasks
		.filter((task) => belongsTo(task, step))
		.toSorted(
			(a, b) =>
				a.requiredLevel - b.requiredLevel ||
				a.unlocksLevel - b.unlocksLevel ||
				(a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
		);
}

/**
 * The level the user has reached in the step. It starts at the step's
 * fromLevel; each level L above it, up to toLevel, is reached when every task
 * of the step that unlocks L or below is done. A step with no tasks stays at
 * its fromLevel. `tasks` may be all tasks: only the step's own count.
 */
export function currentLevel(
	step: StepRange,
	tasks: readonly Task[],
	doneIds: ReadonlySet<string>,
): number {
	const own = tasksForStep(step, tasks);
	if (own.length === 0) return step.fromLevel;
	let level = step.fromLevel;
	while (
		level < step.toLevel &&
		own.every((task) => task.unlocksLevel > level + 1 || doneIds.has(task.id))
	) {
		level += 1;
	}
	return level;
}

/**
 * Done when it is done, whatever the level, so it can always be unchecked;
 * locked when it needs a level above the user's; available otherwise.
 */
export function taskStatus(
	task: Task,
	level: number,
	doneIds: ReadonlySet<string>,
): TaskStatus {
	if (doneIds.has(task.id)) return "done";
	return task.requiredLevel > level ? "locked" : "available";
}

/** How many of the step's tasks are done, and the level that gives. */
export function taskSummary(
	step: StepRange,
	tasks: readonly Task[],
	doneIds: ReadonlySet<string>,
): TaskSummary {
	const own = tasksForStep(step, tasks);
	const done = own.filter((task) => doneIds.has(task.id)).length;
	const total = own.length;
	return {
		done,
		total,
		percent: total === 0 ? null : Math.floor((done / total) * 100),
		currentLevel: currentLevel(step, own, doneIds),
	};
}

/** The step's tasks in order, each with its status. */
export function stepTasks(
	step: StepRange,
	tasks: readonly Task[],
	doneIds: ReadonlySet<string>,
): readonly StepTask[] {
	const own = tasksForStep(step, tasks);
	const level = currentLevel(step, own, doneIds);
	return own.map((task) => ({
		...task,
		status: taskStatus(task, level, doneIds),
	}));
}

/** The first step whose task list has this task, or undefined. */
export function stepForTask<S extends StepRange>(
	steps: readonly S[],
	task: Task,
): S | undefined {
	return steps.find((step) => belongsTo(task, step));
}

export type TaskChangeResult<P extends SavedPath> =
	| Readonly<{
			ok: true;
			/** The path, with the step's status changed if the task changed it. */
			path: P;
			/** The position of the task's step. */
			position: number;
			doneIds: ReadonlySet<string>;
	  }>
	| Readonly<{ ok: false; kind: "no-step" | "locked"; reason: string }>;

/**
 * Checks (`done` true) or unchecks one task, and links the step's status to
 * its tasks (D37, D40): checking the step's last task marks the step done,
 * and checking another task of a to-do step starts it. Unchecking a done
 * task of a done step sets it back to in progress, or to todo when no task
 * stays checked. A step in progress stays in progress, as the user may have
 * started it by hand. A task can be checked only when it is not locked;
 * unchecking is always allowed. Setting a task to what it already is
 * changes nothing, so a status set by hand stays until a task changes.
 */
export function changeTask<P extends SavedPath>(
	path: P,
	task: Task,
	allTasks: readonly Task[],
	doneBefore: ReadonlySet<string>,
	done: boolean,
): TaskChangeResult<P> {
	const step = stepForTask(path.steps, task);
	if (step === undefined) {
		return {
			ok: false,
			kind: "no-step",
			reason: `task ${task.id} is not part of any step of this path`,
		};
	}
	const own = tasksForStep(step, allTasks);
	const wasDone = doneBefore.has(task.id);
	const level = currentLevel(step, own, doneBefore);
	if (done && !wasDone && task.requiredLevel > level) {
		return {
			ok: false,
			kind: "locked",
			reason: `This task needs ${task.skillName} level ${task.requiredLevel}, and you are at level ${level}. Finish the tasks before it first.`,
		};
	}

	const doneIds = new Set(doneBefore);
	if (done) doneIds.add(task.id);
	else doneIds.delete(task.id);

	let changed: P | undefined = path;
	const left = taskSummary(step, own, doneIds);
	if (done && !wasDone) {
		if (left.percent === 100) changed = markDone(path, step.position);
		else if (step.status === "todo") {
			changed = markInProgress(path, step.position);
		}
	} else if (!done && wasDone && step.status === "done") {
		changed =
			left.done > 0
				? markInProgress(path, step.position)
				: markTodo(path, step.position);
	}
	return {
		ok: true,
		// The step came from this path, so both marks find it.
		path: changed ?? path,
		position: step.position,
		doneIds,
	};
}
