import { describe, expect, it } from "vitest";
import type { Role, Skill } from "../../src/domain/data.js";
import {
	newProfileSchema,
	profileSchema,
	unknownGoalRefs,
	unknownSkillRefs,
} from "../../src/domain/profile.js";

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
	gapChoices: [
		{ choice: "add", skillId: 33, targetLevel: 2 },
		{ choice: "remove", skillId: 26 },
	],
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
					goal: { kind: "project", description: "A chat app", skills: [] },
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
			expect(result.error?.issues[0]).toMatchObject({
				path: ["skills", 1],
				message: "this skill is listed more than once",
			});
			expect(accepts({ ...valid, skills: twiceByName })).toBe(false);
		});
	});

	describe("field limits", () => {
		type Case = { label: string; patch: object };
		const long = (n: number) => "x".repeat(n);
		const skill = (fields: object) => ({ skills: [fields] });

		it.each<Case>([
			{ label: "a name of 1 character", patch: { name: "S" } },
			{ label: "a name of 100 characters", patch: { name: long(100) } },
			{ label: "0 years", patch: { yearsOfExperience: 0 } },
			{ label: "60 years", patch: { yearsOfExperience: 60 } },
			{ label: "1 hour a week", patch: { weeklyHours: 1 } },
			{ label: "168 hours a week", patch: { weeklyHours: 168 } },
			{ label: "no skills", patch: { skills: [] } },
			{ label: "no gap choices", patch: { gapChoices: [] } },
			{ label: "level 1", patch: skill({ skillId: 7, level: 1 }) },
			{ label: "level 5", patch: skill({ skillId: 7, level: 5 }) },
			{
				label: "a custom name of 100 characters",
				patch: skill({ customName: long(100), level: 1 }),
			},
		])("accepts $label", ({ patch }) => {
			expect(accepts({ ...valid, ...patch })).toBe(true);
		});

		it.each<Case>([
			{ label: "an id that is not a UUID", patch: { id: "abc" } },
			{ label: "no id", patch: { id: undefined } },
			{ label: "an empty name", patch: { name: "" } },
			{ label: "a name of only spaces", patch: { name: "   " } },
			{ label: "a name of 101 characters", patch: { name: long(101) } },
			{ label: "a name that is not text", patch: { name: 42 } },
			{ label: "-1 years", patch: { yearsOfExperience: -1 } },
			{ label: "61 years", patch: { yearsOfExperience: 61 } },
			{ label: "2.5 years", patch: { yearsOfExperience: 2.5 } },
			{ label: "years as text", patch: { yearsOfExperience: "3" } },
			{ label: "0 hours a week", patch: { weeklyHours: 0 } },
			{ label: "169 hours a week", patch: { weeklyHours: 169 } },
			{ label: "1.5 hours a week", patch: { weeklyHours: 1.5 } },
			{ label: "skills that are not a list", patch: { skills: {} } },
			{ label: "level 2.5", patch: skill({ skillId: 7, level: 2.5 }) },
			{ label: "a level as text", patch: skill({ skillId: 7, level: "3" }) },
			{ label: "a skill with no level", patch: skill({ skillId: 7 }) },
			{ label: "skill id 0", patch: skill({ skillId: 0, level: 3 }) },
			{ label: "skill id 1.5", patch: skill({ skillId: 1.5, level: 3 }) },
			{
				label: "an empty custom name",
				patch: skill({ customName: "  ", level: 3 }),
			},
			{
				label: "a custom name of 101 characters",
				patch: skill({ customName: long(101), level: 3 }),
			},
			{
				label: "an extra field on a skill",
				patch: skill({ skillId: 7, level: 3, note: "x" }),
			},
			{ label: "no goal", patch: { goal: undefined } },
			{
				label: "a role goal with an empty role id",
				patch: { goal: { kind: "role", roleId: "" } },
			},
			{
				label: "a stack goal with skill id 0",
				patch: { goal: { kind: "stack", skillIds: [0] } },
			},
			{
				label: "a project goal with an empty description",
				patch: { goal: { kind: "project", description: " ", skills: [] } },
			},
			{
				label: "a project goal with a description of 2001 characters",
				patch: {
					goal: { kind: "project", description: long(2001), skills: [] },
				},
			},
			{
				label: "a project goal with no skills field",
				patch: { goal: { kind: "project", description: "A chat app" } },
			},
			{ label: "an extra field", patch: { email: "sam@example.com" } },
			{ label: "no gap choices field", patch: { gapChoices: undefined } },
			{
				label: "an add choice with no target level",
				patch: { gapChoices: [{ choice: "add", skillId: 33 }] },
			},
			{
				label: "an add choice with target level 6",
				patch: { gapChoices: [{ choice: "add", skillId: 33, targetLevel: 6 }] },
			},
			{
				label: "a remove choice with a target level",
				patch: {
					gapChoices: [{ choice: "remove", skillId: 33, targetLevel: 2 }],
				},
			},
			{
				label: "an unknown choice",
				patch: { gapChoices: [{ choice: "skip", skillId: 33 }] },
			},
		])("rejects $label", ({ patch }) => {
			expect(accepts({ ...valid, ...patch })).toBe(false);
		});
	});

	it("trims the name and custom skill names", () => {
		const parsed = profileSchema.parse({
			...valid,
			name: "  Sam  ",
			skills: [{ customName: " Deno ", level: 2 }],
		});

		expect(parsed.name).toBe("Sam");
		expect(parsed.skills).toEqual([{ customName: "Deno", level: 2 }]);
	});

	it("counts a custom name with extra spaces as the same skill", () => {
		const skills = [
			{ customName: "Deno", level: 2 },
			{ customName: " deno ", level: 3 },
		];

		expect(accepts({ ...valid, skills })).toBe(false);
	});
});

describe("newProfileSchema", () => {
	it("is a profile without the id and the gap choices", () => {
		const { id, gapChoices, ...newProfile } = valid;

		expect(newProfileSchema.parse(newProfile)).toEqual(newProfile);
		expect(newProfileSchema.safeParse(valid).success).toBe(false);
	});
});

describe("reference checks", () => {
	const skills: Skill[] = [
		{ id: 7, name: "JavaScript", parent_id: null },
		{ id: 26, name: "TypeScript", parent_id: 7 },
	];
	const roles: Role[] = [
		{
			id: "backend-ts",
			name: "Backend Engineer (TypeScript)",
			skills: [{ skillId: 26, skillName: "TypeScript", level: 3 }],
		},
	];
	const dataset = {
		skillsById: new Map(skills.map((s) => [s.id, s])),
		roles,
	};

	it("finds graph skills that do not exist and ignores custom names", () => {
		const list = [
			{ skillId: 26, level: 3 },
			{ skillId: 9999, level: 2 },
			{ customName: "Deno", level: 2 },
		];

		expect(unknownSkillRefs(list, dataset)).toEqual([
			{ path: [1, "skillId"], message: "skill 9999 does not exist" },
		]);
	});

	it("finds every unknown skill, and nothing in an empty list", () => {
		const list = [
			{ skillId: 9998, level: 1 },
			{ skillId: 9999, level: 1 },
		];

		expect(unknownSkillRefs(list, dataset)).toHaveLength(2);
		expect(unknownSkillRefs([], dataset)).toEqual([]);
	});

	it("leaves ids that are not positive integers to the schema", () => {
		expect(unknownSkillRefs([{ skillId: 0, level: 1 }], dataset)).toEqual([]);
		expect(
			unknownGoalRefs({ kind: "stack", skillIds: [-1, 1.5] }, dataset),
		).toEqual([]);
	});

	it("finds a role goal whose role does not exist and names the known roles", () => {
		expect(
			unknownGoalRefs({ kind: "role", roleId: "backend-ts" }, dataset),
		).toEqual([]);
		expect(unknownGoalRefs({ kind: "role", roleId: "chef" }, dataset)).toEqual([
			{
				path: ["roleId"],
				message: 'role "chef" does not exist (known roles: backend-ts)',
			},
		]);
	});

	it("finds goal skills that do not exist", () => {
		expect(
			unknownGoalRefs({ kind: "stack", skillIds: [7, 9999] }, dataset),
		).toEqual([
			{ path: ["skillIds", 1], message: "skill 9999 does not exist" },
		]);
		expect(
			unknownGoalRefs(
				{ kind: "project", description: "A chat app", skills: [] },
				dataset,
			),
		).toEqual([]);
		expect(
			unknownGoalRefs(
				{
					kind: "project",
					description: "A chat app",
					skills: [
						{ skillId: 9999, level: 2 },
						{ skillId: 7, level: 4 },
					],
				},
				dataset,
			),
		).toEqual([
			{ path: ["skills", 0, "skillId"], message: "skill 9999 does not exist" },
		]);
	});
});
