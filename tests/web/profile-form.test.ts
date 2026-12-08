import { describe, expect, it } from "vitest";
import {
	aboutFromFields,
	chatMessageFromFields,
	gapSkillFromFields,
	goalFromFields,
	newProfileFromFields,
	nextAiStatus,
	skillsFromFields,
	skipsFromFields,
} from "../../src/web/profile-form.js";

const catalog = {
	skills: [
		{ id: 13, name: "Docker" },
		{ id: 88, name: "Kubernetes" },
		{ id: 204, name: "Linux" },
	],
};

/** A form's fields as the browser sends them: FormData, in order. */
function form(...entries: (readonly [string, string])[]): FormData {
	const data = new FormData();
	for (const [name, value] of entries) data.append(name, value);
	return data;
}

describe("nextAiStatus (D32)", () => {
	it("turns the badge on after an AI answer, and off after a fallback", () => {
		expect(nextAiStatus("off", { source: "ai" })).toBe("on");
		expect(nextAiStatus("on", { source: "fallback", note: "AI is off" })).toBe(
			"off",
		);
	});

	it("leaves the badge as it was after an answer that did not use AI", () => {
		expect(nextAiStatus("on", undefined)).toBe("on");
		expect(nextAiStatus("off", undefined)).toBe("off");
	});
});

describe("skillsFromFields", () => {
	it("turns a name the graph knows into its skill, case ignored, and keeps other names", () => {
		const fields = form(
			["skill-name", " docker "],
			["skill-level", "3"],
			["skill-name", "Spreadsheets"],
			["skill-level", "4"],
		);

		expect(skillsFromFields(fields, catalog)).toEqual({
			ok: true,
			value: [
				{ skillId: 13, level: 3 },
				{ customName: "Spreadsheets", level: 4 },
			],
		});
	});

	it("leaves out empty rows, and keeps each level with its row", () => {
		const fields = form(
			["skill-name", ""],
			["skill-level", "1"],
			["skill-name", "Linux"],
			["skill-level", "5"],
		);

		expect(skillsFromFields(fields, catalog)).toEqual({
			ok: true,
			value: [{ skillId: 204, level: 5 }],
		});
	});

	it("gives an empty list for no rows", () => {
		expect(skillsFromFields(form(), catalog)).toEqual({ ok: true, value: [] });
	});

	it("names the skill that is listed twice", () => {
		const fields = form(
			["skill-name", "Docker"],
			["skill-level", "2"],
			["skill-name", "DOCKER"],
			["skill-level", "3"],
		);

		expect(skillsFromFields(fields, catalog)).toEqual({
			ok: false,
			message: "skills: DOCKER: this skill is listed more than once",
		});
	});

	it("refuses a row without a level", () => {
		const result = skillsFromFields(form(["skill-name", "Linux"]), catalog);

		expect(result).toMatchObject({
			ok: false,
			message: expect.stringMatching(/^skills: Linux/),
		});
	});
});

describe("goalFromFields", () => {
	it("reads a role", () => {
		const fields = form(["goal-kind", "role"], ["role", "devops-engineer"]);

		expect(goalFromFields(fields)).toEqual({
			ok: true,
			value: { kind: "role", roleId: "devops-engineer" },
		});
	});

	it("reads a stack of skills", () => {
		const fields = form(
			["goal-kind", "stack"],
			["stack", "13"],
			["stack", "88"],
		);

		expect(goalFromFields(fields)).toEqual({
			ok: true,
			value: { kind: "stack", skillIds: [13, 88] },
		});
	});

	it("asks for at least one skill in a stack", () => {
		expect(goalFromFields(form(["goal-kind", "stack"]))).toEqual({
			ok: false,
			message: "goal: pick at least one skill",
		});
	});

	it("reads a project with the ticked skills, each at the level next to it (D19)", () => {
		const fields = form(
			["goal-kind", "project"],
			["project", "  A home lab on a small cluster "],
			["pick", "13"],
			["pick-level-13", "3"],
			["pick-level-204", "2"],
			["pick", "88"],
			["pick-level-88", "4"],
		);

		expect(goalFromFields(fields)).toEqual({
			ok: true,
			value: {
				kind: "project",
				description: "A home lab on a small cluster",
				skills: [
					{ skillId: 13, level: 3 },
					{ skillId: 88, level: 4 },
				],
			},
		});
	});

	it("asks to find and tick skills for a project", () => {
		const fields = form(["goal-kind", "project"], ["project", "A blog"]);

		expect(goalFromFields(fields)).toEqual({
			ok: false,
			message: "goal: find the skills for your project and tick at least one",
		});
	});

	it.each([
		["blank", [["project", " "]]],
		["missing", []],
	] as const)("names the project field when its text is %s", (_, project) => {
		const fields = form(
			["goal-kind", "project"],
			...project,
			["pick", "13"],
			["pick-level-13", "3"],
		);

		expect(goalFromFields(fields)).toMatchObject({
			ok: false,
			message: expect.stringMatching(/^goal: project: /),
		});
	});

	it("refuses a form with no kind of goal", () => {
		expect(goalFromFields(form())).toMatchObject({ ok: false });
	});
});

describe("newProfileFromFields", () => {
	const filled = (...more: [string, string][]) =>
		form(
			["name", " Sam "],
			["years", "2"],
			["hours", "10"],
			["skill-name", "Linux"],
			["skill-level", "2"],
			["goal-kind", "stack"],
			["stack", "88"],
			...more,
		);

	it("reads the whole form", () => {
		expect(newProfileFromFields(filled(), catalog)).toEqual({
			ok: true,
			value: {
				name: "Sam",
				yearsOfExperience: 2,
				weeklyHours: 10,
				skills: [{ skillId: 204, level: 2 }],
				goal: { kind: "stack", skillIds: [88] },
			},
		});
	});

	it("names the field that is wrong, in the form's words", () => {
		const fields = form(
			["name", "Sam"],
			["years", "2"],
			["hours", "0"],
			["goal-kind", "stack"],
			["stack", "88"],
		);

		expect(newProfileFromFields(fields, catalog)).toMatchObject({
			ok: false,
			message: expect.stringMatching(/^hours a week: /),
		});
	});

	it("refuses an empty number field instead of reading it as 0", () => {
		const fields = form(
			["name", "Sam"],
			["years", ""],
			["hours", "10"],
			["goal-kind", "stack"],
			["stack", "88"],
		);

		expect(newProfileFromFields(fields, catalog)).toMatchObject({
			ok: false,
			message: expect.stringMatching(/^years of experience: /),
		});
	});

	it("gives the skills' problem, or the goal's, in the form's words", () => {
		const about: [string, string][] = [
			["name", "Sam"],
			["years", "2"],
			["hours", "10"],
		];
		const twice = form(
			...about,
			["skill-name", "Linux"],
			["skill-level", "2"],
			["skill-name", "linux"],
			["skill-level", "3"],
			["goal-kind", "stack"],
			["stack", "88"],
		);
		const noStack = form(...about, ["goal-kind", "stack"]);

		expect(newProfileFromFields(twice, catalog)).toEqual({
			ok: false,
			message: "skills: linux: this skill is listed more than once",
		});
		expect(newProfileFromFields(noStack, catalog)).toEqual({
			ok: false,
			message: "goal: pick at least one skill",
		});
	});
});

describe("aboutFromFields (D35)", () => {
	it("reads name, years and hours, without the spaces around the name", () => {
		expect(
			aboutFromFields(
				form(["name", " Sam B "], ["years", "4"], ["hours", "6"]),
			),
		).toEqual({
			ok: true,
			value: { name: "Sam B", yearsOfExperience: 4, weeklyHours: 6 },
		});
	});

	it.each([
		{ years: "4", hours: "0", where: "hours a week" },
		{ years: "4", hours: "169", where: "hours a week" },
		{ years: "4", hours: "", where: "hours a week" },
		{ years: "61", hours: "6", where: "years of experience" },
		{ years: "2.5", hours: "6", where: "years of experience" },
		{ years: "", hours: "6", where: "years of experience" },
	])(
		"refuses $years years and $hours hours, naming $where",
		({ years, hours, where }) => {
			const result = aboutFromFields(
				form(["name", "Sam"], ["years", years], ["hours", hours]),
			);

			expect(result).toEqual({
				ok: false,
				message: expect.stringMatching(new RegExp(`^${where}: `)),
			});
		},
	);

	it("asks for a name", () => {
		expect(
			aboutFromFields(form(["name", "  "], ["years", "4"], ["hours", "6"])),
		).toEqual({ ok: false, message: expect.stringMatching(/^name: /) });
	});

	it("reads nothing but name, years and hours", () => {
		const result = aboutFromFields(
			form(
				["name", "Sam"],
				["years", "4"],
				["hours", "6"],
				["skill-name", "Linux"],
				["goal-kind", "role"],
			),
		);

		expect(result.ok && Object.keys(result.value)).toEqual([
			"name",
			"yearsOfExperience",
			"weeklyHours",
		]);
	});
});

describe("gapSkillFromFields", () => {
	it("reads a skill from the graph, case ignored, and the level to reach", () => {
		const fields = form(["gap-skill", " kubernetes "], ["gap-level", "4"]);

		expect(gapSkillFromFields(fields, catalog)).toEqual({
			ok: true,
			value: { skillId: 88, targetLevel: 4 },
		});
	});

	it("asks for a skill when the box is empty", () => {
		const fields = form(["gap-skill", " "], ["gap-level", "3"]);

		expect(gapSkillFromFields(fields, catalog)).toEqual({
			ok: false,
			message: "write the skill to add",
		});
	});

	it("refuses a name the graph does not have", () => {
		const fields = form(["gap-skill", "Knitting"], ["gap-level", "3"]);

		expect(gapSkillFromFields(fields, catalog)).toEqual({
			ok: false,
			message: "Knitting is not in the skill graph: pick a skill from the list",
		});
	});

	it("refuses a level outside 1 to 5", () => {
		const fields = form(["gap-skill", "Docker"], ["gap-level", "0"]);

		expect(gapSkillFromFields(fields, catalog)).toMatchObject({
			ok: false,
			message: expect.stringMatching(/^target level: /),
		});
	});
});

describe("skipsFromFields (D28)", () => {
	const offered = [
		{ skillId: 13, skillName: "Docker" },
		{ skillId: 88, skillName: "Kubernetes" },
		{ skillId: 204, skillName: "Linux" },
	];

	it("skips every skill when all are checked", () => {
		const fields = form(
			["confirm-skip", "13"],
			["confirm-skip", "88"],
			["confirm-skip", "204"],
		);

		expect(skipsFromFields(fields, offered)).toEqual({
			ok: true,
			value: { skip: offered, keep: [] },
		});
	});

	it("keeps the unchecked skills, in the order offered", () => {
		const fields = form(["confirm-skip", "204"], ["confirm-skip", "13"]);

		expect(skipsFromFields(fields, offered)).toEqual({
			ok: true,
			value: {
				skip: [offered[0], offered[2]],
				keep: [offered[1]],
			},
		});
	});

	it("leaves out a value the coach did not offer", () => {
		const fields = form(["confirm-skip", "13"], ["confirm-skip", "7"]);

		expect(skipsFromFields(fields, offered)).toEqual({
			ok: true,
			value: { skip: [offered[0]], keep: [offered[1], offered[2]] },
		});
	});

	it.each([
		["nothing is checked", form()],
		["only values it did not offer are sent", form(["confirm-skip", "7"])],
	])("asks to check a skill when %s", (_, fields) => {
		expect(skipsFromFields(fields, offered)).toEqual({
			ok: false,
			message: "check at least one skill to skip",
		});
	});
});

describe("chatMessageFromFields (D30)", () => {
	it("gives the message, without the spaces around it", () => {
		expect(chatMessageFromFields(form(["message", "  Why Docker?\n"]))).toEqual(
			{
				ok: true,
				value: "Why Docker?",
			},
		);
	});

	it("asks for a message when the box is empty", () => {
		for (const fields of [form(["message", " \n "]), form()]) {
			expect(chatMessageFromFields(fields)).toEqual({
				ok: false,
				message: "write a message to the coach first",
			});
		}
	});

	it("takes 2000 characters, as the server does, and refuses more", () => {
		expect(chatMessageFromFields(form(["message", "a".repeat(2000)])).ok).toBe(
			true,
		);
		expect(chatMessageFromFields(form(["message", "a".repeat(2001)]))).toEqual({
			ok: false,
			message: "a message can have at most 2000 characters",
		});
	});
});
