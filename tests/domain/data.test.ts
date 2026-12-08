import { describe, expect, it } from "vitest";
import {
	DataError,
	type Dataset,
	describeDataset,
	type Estimates,
	kebabName,
	type Prereq,
	parseDataset,
	type RawData,
	type Role,
	type Skill,
	type Task,
} from "../../src/domain/data.js";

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
const task: Task = {
	id: "docker-write-dockerfile",
	skillId: 13,
	skillName: "Docker",
	requiredLevel: 1,
	unlocksLevel: 2,
	description: "Write a Dockerfile for a small app and run it locally.",
};
const valid: RawData = {
	skills,
	roles: [role],
	prereqs: [prereq],
	estimates,
	tasks: [task],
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
		expect(dataset.tasks).toEqual([task]);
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

	it("reports schema problems from every file at once", () => {
		const raw = {
			skills: {},
			roles: [{ ...role, id: "Backend TS" }],
			prereqs: [{ ...prereq, before: "13" }],
			estimates: { ...estimates, defaultHoursPerLevel: 0 },
			tasks: [{ ...task, description: "" }],
		};

		const problems = problemsOf(raw);

		expect(problems).toHaveLength(5);
		expect(problems[0]).toMatch(/^skills\.json at \(top level\): /);
		expect(problems[1]).toBe("roles.json at [0].id: must be kebab-case");
		expect(problems[2]).toMatch(/^prereqs\.json at \[0\]\.before: /);
		expect(problems[3]).toMatch(/^estimates\.json at defaultHoursPerLevel: /);
		expect(problems[4]).toMatch(/^tasks\.json at \[0\]\.description: /);
	});

	it("rejects a role with no skills and a skill level outside 1 to 5", () => {
		const raw = {
			...valid,
			roles: [
				{ ...role, skills: [] },
				{
					...role,
					id: "other",
					skills: [{ skillId: 26, skillName: "TypeScript", level: 0 }],
				},
			],
		};

		const problems = problemsOf(raw);

		expect(problems).toHaveLength(2);
		expect(problems[0]).toMatch(/^roles\.json at \[0\]\.skills: /);
		expect(problems[1]).toMatch(/^roles\.json at \[1\]\.skills\[0\]\.level: /);
	});

	it("rejects a skill with a missing name or a non-integer id", () => {
		const raw = {
			...valid,
			skills: [...skills, { id: 1.5, name: "", parent_id: null }],
		};

		const problems = problemsOf(raw);

		expect(problems).toHaveLength(2);
		expect(problems[0]).toMatch(/^skills\.json at \[4\]\.id: /);
		expect(problems[1]).toMatch(/^skills\.json at \[4\]\.name: /);
	});

	it("accepts a parent that is listed after its child", () => {
		const raw = {
			...valid,
			skills: [
				{ id: 26, name: "TypeScript", parent_id: 7 },
				{ id: 7, name: "JavaScript", parent_id: null },
				{ id: 13, name: "Docker", parent_id: null },
				{ id: 88, name: "Kubernetes", parent_id: null },
			],
		};

		expect(parseDataset(raw).skillsById.get(26)?.parent_id).toBe(7);
	});

	it("rejects a task id that does not start with its skill's name", () => {
		const raw = {
			...valid,
			tasks: [
				{ ...task, id: "write-dockerfile" },
				{ ...task, id: "dockerfile-basics" },
				{ ...task, id: "kubernetes-write-dockerfile" },
			],
		};

		expect(problemsOf(raw)).toEqual([
			'tasks.json: task "write-dockerfile" must start with "docker-", its skill\'s name in kebab-case',
			'tasks.json: task "dockerfile-basics" must start with "docker-", its skill\'s name in kebab-case',
			'tasks.json: task "kubernetes-write-dockerfile" must start with "docker-", its skill\'s name in kebab-case',
		]);
	});

	it("rejects a task id that is not kebab-case", () => {
		const raw = { ...valid, tasks: [{ ...task, id: "docker-Write_File" }] };

		expect(problemsOf(raw)).toEqual([
			"tasks.json at [0].id: must be kebab-case",
		]);
	});

	it("reports a task's wrong skill name once, not as a wrong id too", () => {
		const raw = { ...valid, tasks: [{ ...task, skillName: "Dockr" }] };

		expect(problemsOf(raw)).toEqual([
			'tasks.json: task "docker-write-dockerfile" names skill 13 "Dockr", but skills.json calls it "Docker"',
		]);
	});

	it("rejects a task whose skill does not exist", () => {
		const raw = {
			...valid,
			tasks: [{ ...task, id: "go-write-cli", skillId: 9999, skillName: "Go" }],
		};

		expect(problemsOf(raw)).toEqual([
			'tasks.json: task "go-write-cli" points to skill 9999 ("Go"), which does not exist in skills.json',
		]);
	});

	it("rejects a task whose level range does not go up", () => {
		const raw = {
			...valid,
			tasks: [
				{ ...task, id: "docker-same", requiredLevel: 2, unlocksLevel: 2 },
				{ ...task, id: "docker-down", requiredLevel: 4, unlocksLevel: 3 },
			],
		};

		expect(problemsOf(raw)).toEqual([
			'tasks.json: task "docker-same" has requiredLevel 2 and unlocksLevel 2, but unlocksLevel must be above requiredLevel',
			'tasks.json: task "docker-down" has requiredLevel 4 and unlocksLevel 3, but unlocksLevel must be above requiredLevel',
		]);
	});

	it("rejects task levels outside 1 to 5", () => {
		const raw = {
			...valid,
			tasks: [
				{ ...task, requiredLevel: 0 },
				{ ...task, id: "docker-other", unlocksLevel: 6 },
			],
		};

		const problems = problemsOf(raw);

		expect(problems).toHaveLength(2);
		expect(problems[0]).toMatch(/^tasks\.json at \[0\]\.requiredLevel: /);
		expect(problems[1]).toMatch(/^tasks\.json at \[1\]\.unlocksLevel: /);
	});

	it("rejects a task id that is used twice", () => {
		const raw = {
			...valid,
			tasks: [task, { ...task, requiredLevel: 2, unlocksLevel: 3 }],
		};

		expect(problemsOf(raw)).toEqual([
			'tasks.json: task id "docker-write-dockerfile" is used more than once',
		]);
	});

	it("accepts empty prereqs and no estimate overrides", () => {
		const dataset = parseDataset({
			...valid,
			prereqs: [],
			estimates: { defaultHoursPerLevel: 8, overrides: [] },
			tasks: [],
		});

		expect(dataset.prereqs).toEqual([]);
		expect(dataset.estimates.overrides).toEqual([]);
		expect(dataset.tasks).toEqual([]);
	});
});

describe("kebabName", () => {
	it("lowercases a name and joins its words with dashes", () => {
		expect(kebabName("Docker")).toBe("docker");
		expect(kebabName("REST API")).toBe("rest-api");
		expect(kebabName("Node.js")).toBe("node-js");
		expect(kebabName(".NET Core")).toBe("net-core");
		expect(kebabName("CI/CD")).toBe("ci-cd");
	});
});

describe("Dataset", () => {
	it("cannot be changed, so one request cannot change it for the next", () => {
		// Checked by the type checker: each line must be a type error.
		const change = (dataset: Dataset) => {
			// @ts-expect-error the lists are readonly
			dataset.roles.push(role);
			// @ts-expect-error so are the lists inside each item
			dataset.roles[0]?.skills.pop();
			// @ts-expect-error and the fields of each item
			dataset.estimates.defaultHoursPerLevel = 1;
			// @ts-expect-error and the dataset's own fields
			dataset.skills = [];
			// @ts-expect-error tasks too
			dataset.tasks.push(task);
		};

		expect(change).toBeTypeOf("function");
	});
});

describe("DataError", () => {
	it("counts the problems and lists each on its own line", () => {
		const err = new DataError(["first", "second"]);

		expect(err).toBeInstanceOf(Error);
		expect(err.name).toBe("DataError");
		expect(err.message).toBe(
			"Invalid data files (2 problems):\n- first\n- second",
		);
		expect(err.problems).toEqual(["first", "second"]);
	});
});

describe("describeDataset", () => {
	it("says what the data files hold, for pnpm seed", () => {
		// Only the counts matter here, so each differs: 4, 2, 3 and 5.
		const dataset: Dataset = {
			...parseDataset(valid),
			prereqs: [prereq, prereq],
			roles: [role, role, role],
			tasks: [task, task, task, task, task],
		};

		expect(describeDataset(dataset)).toBe(
			"The data files are valid: 4 skills, 2 prerequisites, 3 roles and 5 tasks, with the hour estimates. Nothing to write: the server reads them each time it starts.",
		);
	});
});
