import { describe, expect, it } from "vitest";
import { upgradeStoredGoal } from "../../src/db/stored-goal.js";

describe("upgradeStoredGoal (D18)", () => {
	it("turns an older project goal's skillIds into skills at level 3", () => {
		expect(
			upgradeStoredGoal({
				kind: "project",
				description: "A chat app",
				skillIds: [13, 9],
			}),
		).toEqual({
			kind: "project",
			description: "A chat app",
			skills: [
				{ skillId: 13, level: 3 },
				{ skillId: 9, level: 3 },
			],
		});
	});

	it.each([
		[
			"a project goal in today's shape",
			{
				kind: "project",
				description: "A chat app",
				skills: [{ skillId: 13, level: 2 }],
			},
		],
		["a role goal", { kind: "role", roleId: "devops" }],
		["a stack goal", { kind: "stack", skillIds: [13] }],
		["something that is not a goal", "not a goal"],
		["null", null],
	])("leaves %s as it is", (_, goal) => {
		expect(upgradeStoredGoal(goal)).toEqual(goal);
	});
});
