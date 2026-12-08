import { and, eq } from "drizzle-orm";
import type { SavedPath } from "../domain/path.js";
import type { Db } from "./client.js";
import { writeStepStatuses } from "./paths.js";
import { paths, taskProgress } from "./schema.js";

// The tasks a profile has done (D37), kept per profile so they survive a replan.

/** The ids of the tasks the profile has done. */
export function getDoneTaskIds(db: Db, profileId: string): ReadonlySet<string> {
	const rows = db
		.select({ taskId: taskProgress.taskId })
		.from(taskProgress)
		.where(eq(taskProgress.profileId, profileId))
		.all();
	return new Set(rows.map((row) => row.taskId));
}

/** The done task ids of the profile whose path this is; empty if there is no such path. */
export function getDoneTaskIdsForPath(
	db: Db,
	pathId: string,
): ReadonlySet<string> {
	const rows = db
		.select({ taskId: taskProgress.taskId })
		.from(taskProgress)
		.innerJoin(paths, eq(paths.profileId, taskProgress.profileId))
		.where(eq(paths.id, pathId))
		.all();
	return new Set(rows.map((row) => row.taskId));
}

/**
 * Saves one task as done or not done, and the statuses of the path's steps
 * with it, in one transaction. Setting a task to what it already is changes
 * nothing. Returns the path as stored; undefined if it does not exist.
 */
export function saveTaskChange(
	db: Db,
	change: Readonly<{ profileId: string; taskId: string; done: boolean }>,
	path: Pick<SavedPath, "id" | "steps">,
): SavedPath | undefined {
	const { profileId, taskId, done } = change;
	return db.transaction((tx) => {
		if (done) {
			tx.insert(taskProgress)
				.values({ profileId, taskId })
				.onConflictDoNothing()
				.run();
		} else {
			tx.delete(taskProgress)
				.where(
					and(
						eq(taskProgress.profileId, profileId),
						eq(taskProgress.taskId, taskId),
					),
				)
				.run();
		}
		return writeStepStatuses(tx, path);
	});
}
