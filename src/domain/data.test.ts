import { describe, expect, it } from "vitest";
import {
	DataError,
	type Estimates,
	type Prereq,
	parseDataset,
	type RawData,
	type Role,
	type Skill,
} from "./data.js";

const skills: Skill[] = [
	{ id: 7, name: "JavaScript", parent_id: null },
	{ id: 26, name: "TypeScript", parent_id: 7 },
	{ id: 13, name: "Docker", parent_id: null },
	{ id: 88, name: "Kubernetes", parent_id: null },
];
const role: Role = {
	id: "backend-ts",
	name: "Backend Engineer (TypeScript)",
	skills: [{ skillId: 26, skillName: "TypeScript", level: 4 }],
};
const prereq: Prereq = {
	before: 13,
	beforeName: "Docker",
	after: 88,
	afterName: "Kubernetes",
};
const estimates: Estimates = {
	defaultHoursPerLevel: 8,
	overrides: [{ skillId: 88, skillName: "Kubernetes", hoursPerLevel: 15 }],
};
const valid: RawData = {
	skills,
	roles: [role],
	prereqs: [prereq],
	estimates,
};

function problemsOf(raw: RawData): readonly string[] {
	try {
		parseDataset(raw);
	} catch (err) {
		if (err instanceof DataError) {
			return err.problems;
		}
		throw err;
	}
	throw new Error("expected parseDataset to throw a DataError");
}

describe("parseDataset", () => {
	it("returns typed data with skills indexed by id", () => {
		const dataset = parseDataset(valid);

		expect(dataset.roles[0]?.id).toBe("backend-ts");
		expect(dataset.prereqs).toHaveLength(1);
		expect(dataset.skillsById.get(26)?.name).toBe("TypeScript");
		expect(dataset.estimates.defaultHoursPerLevel).toBe(8);
	});

	it("rejects a role that points to a skill id that does not exist", () => {
		const raw = {
			...valid,
			roles: [
				{ ...role, skills: [{ skillId: 9999, skillName: "Go", level: 3 }] },
			],
		};

		expect(() => parseDataset(raw)).toThrow(
			'Invalid data files (1 problem):\n- roles.json: role "backend-ts" points to skill 9999 ("Go"), which does not exist in skills.json',
		);
	});

	it("rejects a prereq whose before or after skill does not exist", () => {
		const raw = {
			...valid,
			prereqs: [
				{ ...prereq, before: 9998, beforeName: "Swarm" },
				{ ...prereq, after: 9999, afterName: "Nomad" },
			],
		};

		expect(problemsOf(raw)).toEqual([
			'prereqs.json: pair 1 (Swarm -> Kubernetes) points to skill 9998 ("Swarm"), which does not exist in skills.json',
			'prereqs.json: pair 2 (Docker -> Nomad) points to skill 9999 ("Nomad"), which does not exist in skills.json',
		]);
	});

	it("rejects a name that does not match its skill id", () => {
		const raw = {
			...valid,
			roles: [
				{ ...role, skills: [{ skillId: 26, skillName: "TS", level: 4 }] },
			],
		};

		expect(problemsOf(raw)).toEqual([
			'roles.json: role "backend-ts" names skill 26 "TS", but skills.json calls it "TypeScript"',
		]);
	});

	it("rejects an estimate override for a skill that does not exist", () => {
		const raw = {
			...valid,
			estimates: {
				...estimates,
				overrides: [{ skillId: 9999, skillName: "Go", hoursPerLevel: 10 }],
			},
		};

		expect(problemsOf(raw)).toEqual([
			'estimates.json: an override points to skill 9999 ("Go"), which does not exist in skills.json',
		]);
	});

	it("rejects duplicate skill ids and parents that do not exist", () => {
		const raw = {
			...valid,
			skills: [
				...skills,
				{ id: 7, name: "JavaScript again", parent_id: null },
				{ id: 50, name: "Orphan", parent_id: 404 },
			],
		};

		expect(problemsOf(raw)).toEqual([
			"skills.json: skill id 7 is used more than once",
			'skills.json: skill 50 ("Orphan") has parent 404, which does not exist',
		]);
	});

	it("reports schema errors with the file and the path to the bad value", () => {
		const raw = {
			...valid,
			roles: [
				{
					...role,
					skills: [{ skillId: 26, skillName: "TypeScript", level: 6 }],
				},
			],
			prereqs: [{ ...prereq, extra: true }],
		};

		const problems = problemsOf(raw);

		expect(problems).toHaveLength(2);
		expect(problems[0]).toMatch(/^roles\.json at \[0\]\.skills\[0\]\.level: /);
		expect(problems[1]).toMatch(/^prereqs\.json at \[0\]: .*extra/);
	});

	it("reports every problem at once, across files", () => {
		const raw = {
			...valid,
			roles: [
				{ ...role, skills: [{ skillId: 9999, skillName: "Go", level: 3 }] },
			],
			prereqs: [{ ...prereq, after: 9998, afterName: "Nomad" }],
		};

		expect(problemsOf(raw)).toHaveLength(2);
	});
});
