import { and, asc, desc, eq, gt, max, sql } from "drizzle-orm";
import type { AiMeta } from "../domain/ai-meta.js";
import {
	type Path,
	type PathStep,
	type SavedPath,
	type StepStatus,
	type StepTip,
	savedPathSchema,
	weeksFor,
} from "../domain/path.js";
import type { Goal } from "../domain/profile.js";
import type { Db } from "./client.js";
import { pathSteps, paths, profiles } from "./schema.js";
import { upgradeStoredGoal } from "./stored-goal.js";

/** The database itself, or a transaction on it. */
export type Conn = Pick<Db, "select" | "insert" | "update">;

/** A step to save. Without a status it starts as "todo"; without a tip it has none. */
export type PlanStep = PathStep & {
	readonly status?: StepStatus;
	readonly tip?: StepTip | null;
};

/**
 * A built path with the goal and weekly hours it was built for. Only the saved
 * step fields are needed: a step's importance and unlocks are not stored.
 */
export type PathPlan = {
	goal: Goal;
	weeklyHours: number;
	path: Omit<Path, "steps"> & { steps: readonly PlanStep[] };
	/** How the AI tips were made (D24). Left out when the AI was not asked. */
	meta?: AiMeta;
};

/**
 * Saves a new path for the profile, with its steps' statuses and AI tips.
 * Older paths are kept (D10). Returns undefined if the profile does not exist.
 */
export function savePath(
	db: Db,
	profileId: string,
	plan: PathPlan,
): SavedPath | undefined {
	return db.transaction((tx) => {
		const profile = tx
			.select({ id: profiles.id })
			.from(profiles)
			.where(eq(profiles.id, profileId))
			.get();
		if (profile === undefined) return undefined;

		// The next version for this profile (D27); the transaction keeps it unique.
		const latest = tx
			.select({ version: max(paths.version) })
			.from(paths)
			.where(eq(paths.profileId, profileId))
			.get();
		const { id } = tx
			.insert(paths)
			.values({
				profileId,
				version: (latest?.version ?? 0) + 1,
				goal: plan.goal,
				weeklyHours: plan.weeklyHours,
				totalHours: plan.path.totalHours,
				aiSource: plan.meta?.source ?? null,
				aiNote: plan.meta?.source === "fallback" ? plan.meta.note : null,
			})
			.returning({ id: paths.id })
			.get();
		if (plan.path.steps.length > 0) {
			tx.insert(pathSteps)
				.values(
					plan.path.steps.map((step, i) => ({
						pathId: id,
						position: i + 1,
						skillId: step.skillId,
						fromLevel: step.fromLevel,
						toLevel: step.toLevel,
						hours: step.hours,
						reason: step.reason,
						status: step.status ?? "todo",
						...tipColumns(step.tip ?? null),
					})),
				)
				.run();
		}
		return readPath(tx, id);
	});
}

/** The profile's newest path, or undefined if it has none. */
export function getLatestPath(
	db: Db,
	profileId: string,
): SavedPath | undefined {
	const newest = db
		.select({ id: paths.id })
		.from(paths)
		.where(eq(paths.profileId, profileId))
		.orderBy(desc(paths.version))
		.limit(1)
		.get();
	return newest === undefined ? undefined : readPath(db, newest.id);
}

/**
 * Whether the path is its profile's newest version (D27), the only one a
 * step change may go to (D43). False for a path that does not exist.
 */
export function isNewestPath(db: Db, pathId: string): boolean {
	const path = db
		.select({ profileId: paths.profileId, version: paths.version })
		.from(paths)
		.where(eq(paths.id, pathId))
		.get();
	if (path === undefined) return false;
	const newer = db
		.select({ id: paths.id })
		.from(paths)
		.where(
			and(eq(paths.profileId, path.profileId), gt(paths.version, path.version)),
		)
		.limit(1)
		.get();
	return newer === undefined;
}

/** The path with this id, or undefined if there is none. */
export function getPath(db: Db, pathId: string): SavedPath | undefined {
	return readPath(db, pathId);
}

/**
 * Stores the status of every step of the path, as progress changes it (D25),
 * and returns the path as stored. Undefined if the path does not exist.
 */
export function saveStepStatuses(
	db: Db,
	path: Pick<SavedPath, "id" | "steps">,
): SavedPath | undefined {
	return db.transaction((tx) => writeStepStatuses(tx, path));
}

/**
 * saveStepStatuses without its own transaction, for a caller that saves
 * more in the same one, such as a task change (D37).
 */
export function writeStepStatuses(
	conn: Conn,
	path: Pick<SavedPath, "id" | "steps">,
): SavedPath | undefined {
	for (const step of path.steps) {
		conn
			.update(pathSteps)
			.set({ status: step.status })
			.where(
				and(
					eq(pathSteps.pathId, path.id),
					eq(pathSteps.position, step.position),
				),
			)
			.run();
	}
	return readPath(conn, path.id);
}

/**
 * Stores the position of every step of the path after a move (D28), and
 * returns the path as stored. Steps are matched by skill id, which is
 * unique in a path. Undefined if the path does not exist.
 */
export function saveStepOrder(
	db: Db,
	path: Pick<SavedPath, "id" | "steps">,
): SavedPath | undefined {
	return db.transaction((tx) => {
		// Every position moves past the highest one first, so no two steps
		// share a position on the way (path_steps_path_position_unique).
		const highest = tx
			.select({ position: max(pathSteps.position) })
			.from(pathSteps)
			.where(eq(pathSteps.pathId, path.id))
			.get();
		tx.update(pathSteps)
			.set({ position: sql`${pathSteps.position} + ${highest?.position ?? 0}` })
			.where(eq(pathSteps.pathId, path.id))
			.run();
		for (const step of path.steps) {
			tx.update(pathSteps)
				.set({ position: step.position })
				.where(
					and(
						eq(pathSteps.pathId, path.id),
						eq(pathSteps.skillId, step.skillId),
					),
				)
				.run();
		}
		return readPath(tx, path.id);
	});
}

/** Rows to a SavedPath. Parsed with Zod, because the database cannot check the goal JSON. */
function readPath(conn: Conn, id: string): SavedPath | undefined {
	const row = conn.select().from(paths).where(eq(paths.id, id)).get();
	if (row === undefined) return undefined;
	const stepRows = conn
		.select()
		.from(pathSteps)
		.where(eq(pathSteps.pathId, id))
		.orderBy(asc(pathSteps.position))
		.all();

	return savedPathSchema.parse({
		id: row.id,
		version: row.version,
		createdAt: row.createdAt.toISOString(),
		goal: upgradeStoredGoal(row.goal),
		weeklyHours: row.weeklyHours,
		totalHours: row.totalHours,
		weeks: weeksFor(row.totalHours, row.weeklyHours),
		steps: stepRows.map((s) => ({
			position: s.position,
			skillId: s.skillId,
			fromLevel: s.fromLevel,
			toLevel: s.toLevel,
			hours: s.hours,
			reason: s.reason,
			status: s.status,
			tip: storedTip(s),
		})),
		...storedMeta(row),
	});
}

/** The two meta columns back as { meta }, or as nothing when the AI was not asked. */
function storedMeta(row: { aiSource: string | null; aiNote: string | null }) {
	if (row.aiSource === null) return {};
	return {
		meta:
			row.aiNote === null
				? { source: row.aiSource }
				: { source: row.aiSource, note: row.aiNote },
	};
}

/** A tip as the three path_steps columns (D22). */
function tipColumns(tip: StepTip | null) {
	return {
		tip: tip?.action ?? null,
		tipReason: tip?.reason ?? null,
		plannedHours: tip?.action === "shorten" ? tip.plannedHours : null,
	};
}

/** The three tip columns back as a tip. savedPathSchema checks the result. */
function storedTip(row: ReturnType<typeof tipColumns>): unknown {
	if (row.tip === null) return null;
	return row.tip === "shorten"
		? {
				action: "shorten",
				reason: row.tipReason,
				plannedHours: row.plannedHours,
			}
		: { action: "skip", reason: row.tipReason };
}
