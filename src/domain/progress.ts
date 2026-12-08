import { type SavedPath, type StepStatus, weeksFor } from "./path.js";

// Progress on a saved path (D25). Steps are found by position, which is
// unique in a path. These functions never change the path they are given.

type Step = SavedPath["steps"][number];

/**
 * A copy of the path with one step set to `status`, or undefined if the path
 * has no step at that position. Any step can be marked, in any order, and a
 * done step can become skipped or the other way round (D25).
 */
function withStatus<P extends SavedPath>(
	path: P,
	position: number,
	status: StepStatus,
): P | undefined {
	if (!path.steps.some((step) => step.position === position)) return undefined;
	return {
		...path,
		steps: path.steps.map((step) =>
			step.position === position ? { ...step, status } : step,
		),
	};
}

/** The path with the step at `position` done; undefined if there is no such step. */
export function markDone<P extends SavedPath>(
	path: P,
	position: number,
): P | undefined {
	return withStatus(path, position, "done");
}

/**
 * The path with the step at `position` back to todo; undefined if there is no
 * such step. Unchecking a task of a done step reopens it (D37).
 */
export function markTodo<P extends SavedPath>(
	path: P,
	position: number,
): P | undefined {
	return withStatus(path, position, "todo");
}

/** The path with the step at `position` skipped; undefined if there is no such step. */
export function markSkipped<P extends SavedPath>(
	path: P,
	position: number,
): P | undefined {
	return withStatus(path, position, "skipped");
}

/**
 * The step to work on: the first todo step whose earlier steps are all done
 * or skipped. Every step before the first todo step is done or skipped, so
 * that is simply the first todo step. A saved path is in prerequisite order
 * (D9) and keeps that order, so a step is never next before its
 * prerequisites. Undefined when nothing is left to do.
 */
export function nextStep<S extends Step>(path: {
	readonly steps: readonly S[];
}): S | undefined {
	return path.steps
		.toSorted((a, b) => a.position - b.position)
		.find((step) => step.status === "todo");
}

export type ProgressSummary = {
	/** Done hours out of the hours of steps not skipped, rounded down: 100 only when nothing is left. */
	readonly percentDone: number;
	/** Hours of the todo steps. */
	readonly hoursLeft: number;
	/** Weeks those hours take at the path's weekly hours, rounded up. */
	readonly weeksLeft: number;
	/** Hours of the skipped steps, whether the AI or the user skipped them. */
	readonly hoursSkipped: number;
	/** Skipped hours out of all the steps' hours, rounded down: 100 only when every step is skipped. */
	readonly percentSkipped: number;
};

/**
 * How far along the path is, counted in hours (D25). Skipped steps count
 * neither as done nor as left, so a path the AI trimmed still starts at 0%;
 * their hours are counted on their own.
 */
export function summary(
	path: Pick<SavedPath, "steps" | "weeklyHours">,
): ProgressSummary {
	const hoursWith = (status: StepStatus) =>
		path.steps
			.filter((step) => step.status === status)
			.reduce((sum, step) => sum + step.hours, 0);
	const done = hoursWith("done");
	const hoursLeft = hoursWith("todo");
	const hoursSkipped = hoursWith("skipped");
	const planned = done + hoursLeft;
	const all = planned + hoursSkipped;
	return {
		percentDone: planned === 0 ? 100 : Math.floor((done / planned) * 100),
		hoursLeft,
		weeksLeft: weeksFor(hoursLeft, path.weeklyHours),
		hoursSkipped,
		percentSkipped: all === 0 ? 0 : Math.floor((hoursSkipped / all) * 100),
	};
}
