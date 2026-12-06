import { z } from "zod";
import { defaultTargetLevel } from "../domain/gap.js";

/** A project goal as saved before project goals had a level per skill. */
const projectGoalWithSkillIds = z.looseObject({
	kind: z.literal("project"),
	skillIds: z.array(z.unknown()),
});

/**
 * A goal read from the database, in today's shape (D18): an older project
 * goal's `skillIds` become `skills` at level 3, the target they had then.
 * Anything else is returned as it is, for the goal schema to check.
 */
export function upgradeStoredGoal(goal: unknown): unknown {
	const old = projectGoalWithSkillIds.safeParse(goal);
	if (!old.success) return goal;
	const { skillIds, ...rest } = old.data;
	return {
		...rest,
		skills: skillIds.map((skillId) => ({ skillId, level: defaultTargetLevel })),
	};
}
