import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DataError } from "../src/domain/data.js";
import { defaultDataDir, loadDataset } from "../src/load-data.js";

const files = [
	"skills.json",
	"roles.json",
	"prereqs.json",
	"estimates.json",
	"tasks.json",
];
const tempDirs: string[] = [];

/** Copies the real data files into a fresh temp folder that a test can break. */
function copyOfDataDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "skillpath-data-"));
	tempDirs.push(dir);
	for (const file of files) {
		copyFileSync(join(defaultDataDir, file), join(dir, file));
	}
	return dir;
}

/** The problems loadDataset reports for this folder. */
function problemsOf(dir: string): readonly string[] {
	try {
		loadDataset(dir);
	} catch (err) {
		if (err instanceof DataError) return err.problems;
		throw err;
	}
	throw new Error("expected loadDataset to throw a DataError");
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

describe("loadDataset", () => {
	it("loads and validates the real data files", () => {
		const dataset = loadDataset();

		expect(dataset.skills).toHaveLength(100);
		expect(dataset.roles).toHaveLength(8);
		expect(dataset.prereqs).toHaveLength(21);
		expect(dataset.estimates.defaultHoursPerLevel).toBe(8);
		expect(dataset.tasks).toHaveLength(503);
	});

	it("gives each skill with tasks 3 to 6 of them, with no links", () => {
		const dataset = loadDataset();
		const counts = new Map<string, number>();
		for (const task of dataset.tasks) {
			counts.set(task.skillName, (counts.get(task.skillName) ?? 0) + 1);
		}

		for (const [skill, count] of counts) {
			expect(count, skill).toBeGreaterThanOrEqual(3);
			expect(count, skill).toBeLessThanOrEqual(6);
		}
		expect(
			dataset.tasks.filter((t) => /https?:|www\./.test(t.description)),
		).toEqual([]);
	});

	it("has tasks for every skill that unlock levels 2, 3 and 4, so every step to those levels has tasks", () => {
		const dataset = loadDataset();

		for (const skill of dataset.skills) {
			const unlocks = new Set(
				dataset.tasks
					.filter((t) => t.skillId === skill.id)
					.map((t) => t.unlocksLevel),
			);
			expect(
				[2, 3, 4].filter((level) => !unlocks.has(level)),
				skill.name,
			).toEqual([]);
		}
	});

	it("names the file when one is missing", () => {
		const dir = copyOfDataDir();
		rmSync(join(dir, "roles.json"));

		expect(() => loadDataset(dir)).toThrow(/- Could not read roles\.json: /);
	});

	it("names the file when its JSON is broken", () => {
		const dir = copyOfDataDir();
		writeFileSync(join(dir, "prereqs.json"), "[{ not json");

		expect(() => loadDataset(dir)).toThrow(
			/- prereqs\.json is not valid JSON: /,
		);
	});

	it("rejects a role that points to a skill id that does not exist", () => {
		const dir = copyOfDataDir();
		writeFileSync(
			join(dir, "roles.json"),
			JSON.stringify([
				{
					id: "go-dev",
					name: "Go Developer",
					skills: [{ skillId: 9999, skillName: "Go", level: 3 }],
				},
			]),
		);

		expect(() => loadDataset(dir)).toThrow(
			'roles.json: role "go-dev" points to skill 9999 ("Go"), which does not exist in skills.json',
		);
	});

	it("reports every missing and broken file at once", () => {
		const dir = copyOfDataDir();
		rmSync(join(dir, "roles.json"));
		writeFileSync(join(dir, "prereqs.json"), "[{ not json");

		const problems = problemsOf(dir);

		expect(problems).toHaveLength(2);
		expect(problems[0]).toMatch(/^Could not read roles\.json: /);
		expect(problems[1]).toMatch(/^prereqs\.json is not valid JSON: /);
	});

	it("names all five files when the folder does not exist", () => {
		const problems = problemsOf(join(copyOfDataDir(), "missing"));

		expect(problems.map((p) => p.split(":")[0])).toEqual([
			"Could not read skills.json",
			"Could not read roles.json",
			"Could not read prereqs.json",
			"Could not read estimates.json",
			"Could not read tasks.json",
		]);
	});

	it("rejects valid JSON with the wrong shape", () => {
		const dir = copyOfDataDir();
		writeFileSync(join(dir, "skills.json"), "{}");

		expect(problemsOf(dir)).toEqual([
			expect.stringMatching(/^skills\.json at \(top level\): /),
		]);
	});

	it("rejects a broken tasks file with the task and the rule", () => {
		const dir = copyOfDataDir();
		writeFileSync(
			join(dir, "tasks.json"),
			JSON.stringify([
				{
					id: "docker-compose-basics",
					skillId: 13,
					skillName: "Docker",
					requiredLevel: 3,
					unlocksLevel: 3,
					description: "Write a Compose file for an app and its database.",
				},
			]),
		);

		expect(problemsOf(dir)).toEqual([
			'tasks.json: task "docker-compose-basics" has requiredLevel 3 and unlocksLevel 3, but unlocksLevel must be above requiredLevel',
		]);
	});

	it("loads an empty prereqs file", () => {
		const dir = copyOfDataDir();
		writeFileSync(join(dir, "prereqs.json"), "[]");

		expect(loadDataset(dir).prereqs).toEqual([]);
	});
});
