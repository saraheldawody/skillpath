import { asc, eq } from "drizzle-orm";
import {
	type About,
	type GapChoice,
	type Goal,
	type NewProfile,
	type Profile,
	type ProfileSkill,
	profileSchema,
} from "../domain/profile.js";
import type { Db } from "./client.js";
import { gapChoices, profileSkills, profiles } from "./schema.js";
import { upgradeStoredGoal } from "./stored-goal.js";

/** The database itself, or a transaction on it. */
type Conn = Pick<Db, "select" | "insert" | "update" | "delete">;

/** Stores a new profile with its skills and returns it with its new id. */
export function createProfile(db: Db, input: NewProfile): Profile {
	return db.transaction((tx) => {
		const { id } = tx
			.insert(profiles)
			.values({
				name: input.name,
				yearsExperience: input.yearsOfExperience,
				weeklyHours: input.weeklyHours,
				goal: input.goal,
			})
			.returning({ id: profiles.id })
			.get();
		insertSkills(tx, id, input.skills);
		return { id, ...input, gapChoices: [] };
	});
}

/** Reads a profile and its skills, in the order they were added. */
export function getProfile(db: Db, id: string): Profile | undefined {
	return readProfile(db, id);
}

/** Replaces the whole skill list. Returns undefined if the profile does not exist. */
export function replaceSkills(
	db: Db,
	id: string,
	skills: readonly ProfileSkill[],
): Profile | undefined {
	return db.transaction((tx) => {
		if (!exists(tx, id)) return undefined;
		tx.delete(profileSkills).where(eq(profileSkills.profileId, id)).run();
		insertSkills(tx, id, skills);
		return readProfile(tx, id);
	});
}

/** Sets the goal. Returns undefined if the profile does not exist. */
export function setGoal(db: Db, id: string, goal: Goal): Profile | undefined {
	return db.transaction((tx) => {
		const { changes } = tx
			.update(profiles)
			.set({ goal })
			.where(eq(profiles.id, id))
			.run();
		return changes === 0 ? undefined : readProfile(tx, id);
	});
}

/** Sets name, years and hours (D35). Returns undefined if the profile does not exist. */
export function setAbout(
	db: Db,
	id: string,
	about: About,
): Profile | undefined {
	return db.transaction((tx) => {
		const { changes } = tx
			.update(profiles)
			.set({
				name: about.name,
				yearsExperience: about.yearsOfExperience,
				weeklyHours: about.weeklyHours,
			})
			.where(eq(profiles.id, id))
			.run();
		return changes === 0 ? undefined : readProfile(tx, id);
	});
}

/**
 * Saves the user's choice to add a skill to their gap or remove it.
 * A second choice for the same skill replaces the first.
 * Returns undefined if the profile does not exist.
 */
export function saveGapChoice(
	db: Db,
	id: string,
	choice: GapChoice,
): Profile | undefined {
	return db.transaction((tx) => {
		if (!exists(tx, id)) return undefined;
		const targetLevel = choice.choice === "add" ? choice.targetLevel : null;
		tx.insert(gapChoices)
			.values({
				profileId: id,
				skillId: choice.skillId,
				choice: choice.choice,
				targetLevel,
			})
			.onConflictDoUpdate({
				target: [gapChoices.profileId, gapChoices.skillId],
				set: { choice: choice.choice, targetLevel },
			})
			.run();
		return readProfile(tx, id);
	});
}

function exists(conn: Conn, id: string): boolean {
	const row = conn
		.select({ id: profiles.id })
		.from(profiles)
		.where(eq(profiles.id, id))
		.get();
	return row !== undefined;
}

function insertSkills(
	conn: Conn,
	profileId: string,
	skills: readonly ProfileSkill[],
): void {
	if (skills.length === 0) return;
	conn
		.insert(profileSkills)
		.values(
			skills.map((skill) =>
				"skillId" in skill
					? { profileId, skillId: skill.skillId, level: skill.level }
					: { profileId, customName: skill.customName, level: skill.level },
			),
		)
		.run();
}

/** Rows to a Profile. Parsed with Zod, because the database cannot check the goal JSON. */
function readProfile(conn: Conn, id: string): Profile | undefined {
	const row = conn.select().from(profiles).where(eq(profiles.id, id)).get();
	if (row === undefined) return undefined;
	const skillRows = conn
		.select()
		.from(profileSkills)
		.where(eq(profileSkills.profileId, id))
		.orderBy(asc(profileSkills.id))
		.all();
	const choiceRows = conn
		.select()
		.from(gapChoices)
		.where(eq(gapChoices.profileId, id))
		.orderBy(asc(gapChoices.id))
		.all();

	return profileSchema.parse({
		id: row.id,
		name: row.name,
		yearsOfExperience: row.yearsExperience,
		weeklyHours: row.weeklyHours,
		skills: skillRows.map((s) =>
			s.skillId !== null
				? { skillId: s.skillId, level: s.level }
				: { customName: s.customName, level: s.level },
		),
		goal: upgradeStoredGoal(row.goal),
		gapChoices: choiceRows.map((c) =>
			c.choice === "add"
				? { choice: c.choice, skillId: c.skillId, targetLevel: c.targetLevel }
				: { choice: c.choice, skillId: c.skillId },
		),
	});
}
