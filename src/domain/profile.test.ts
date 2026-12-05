import { describe, expect, it } from "vitest";
import { profileSchema } from "./profile.js";

const valid = {
	id: "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60",
	name: "Sam",
	yearsOfExperience: 3,
	weeklyHours: 10,
	skills: [
		{ skillId: 7, level: 3 },
		{ customName: "Deno", level: 2 },
	],
	goal: { kind: "role", roleId: "backend-ts" },
};

const accepts = (value: unknown): boolean =>
	profileSchema.safeParse(value).success;

describe("profileSchema", () => {
	it("accepts a profile with a graph skill and a custom skill", () => {
		expect(profileSchema.parse(valid)).toEqual(valid);
	});

	describe("goal", () => {
		it("accepts each of the three kinds", () => {
			expect(accepts(valid)).toBe(true);
			expect(
				accepts({ ...valid, goal: { kind: "stack", skillIds: [26, 33] } }),
			).toBe(true);
			expect(
				accepts({
					...valid,
					goal: { kind: "project", description: "A chat app", skillIds: [] },
				}),
			).toBe(true);
		});

		it("rejects a stack goal with no skills", () => {
			expect(accepts({ ...valid, goal: { kind: "stack", skillIds: [] } })).toBe(
				false,
			);
		});

		it("rejects an unknown kind, and fields from another kind", () => {
			expect(accepts({ ...valid, goal: { kind: "job", roleId: "x" } })).toBe(
				false,
			);
			expect(
				accepts({ ...valid, goal: { kind: "role", skillIds: [26] } }),
			).toBe(false);
		});
	});

	describe("skills", () => {
		it("needs exactly one of skillId and customName", () => {
			const both = { skillId: 7, customName: "JS", level: 3 };
			const neither = { level: 3 };

			expect(accepts({ ...valid, skills: [both] })).toBe(false);
			expect(accepts({ ...valid, skills: [neither] })).toBe(false);
		});

		it("rejects levels outside 1 to 5", () => {
			expect(accepts({ ...valid, skills: [{ skillId: 7, level: 0 }] })).toBe(
				false,
			);
			expect(accepts({ ...valid, skills: [{ skillId: 7, level: 6 }] })).toBe(
				false,
			);
		});

		it("rejects the same skill listed twice", () => {
			const twiceById = [
				{ skillId: 7, level: 3 },
				{ skillId: 7, level: 4 },
			];
			const twiceByName = [
				{ customName: "Deno", level: 2 },
				{ customName: "deno", level: 3 },
			];

			const result = profileSchema.safeParse({ ...valid, skills: twiceById });
			expect(result.success).toBe(false);
			expect(result.error?.issues[0]?.message).toBe(
				"this skill is listed more than once",
			);
			expect(accepts({ ...valid, skills: twiceByName })).toBe(false);
		});
	});

	it("rejects weekly hours and years outside their ranges", () => {
		expect(accepts({ ...valid, weeklyHours: 0 })).toBe(false);
		expect(accepts({ ...valid, yearsOfExperience: -1 })).toBe(false);
	});
});
