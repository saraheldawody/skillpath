import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DataError } from "../src/domain/data.js";
import { defaultDataDir, loadDataset } from "../src/load-data.js";

const files = ["skills.json", "roles.json", "prereqs.json", "estimates.json"];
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

	it("names all four files when the folder does not exist", () => {
		const problems = problemsOf(join(copyOfDataDir(), "missing"));

		expect(problems.map((p) => p.split(":")[0])).toEqual([
			"Could not read skills.json",
			"Could not read roles.json",
			"Could not read prereqs.json",
			"Could not read estimates.json",
		]);
	});

	it("rejects valid JSON with the wrong shape", () => {
		const dir = copyOfDataDir();
		writeFileSync(join(dir, "skills.json"), "{}");

		expect(problemsOf(dir)).toEqual([
			expect.stringMatching(/^skills\.json at \(top level\): /),
		]);
	});

	it("loads an empty prereqs file", () => {
		const dir = copyOfDataDir();
		writeFileSync(join(dir, "prereqs.json"), "[]");

		expect(loadDataset(dir).prereqs).toEqual([]);
	});
});
