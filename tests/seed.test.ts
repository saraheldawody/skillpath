import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { defaultDataDir } from "../src/load-data.js";

// pnpm seed runs src/seed.ts: these tests run it the same way, in a child process.

const root = fileURLToPath(new URL("..", import.meta.url));
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

function seed(...args: string[]) {
	const result = spawnSync(
		process.execPath,
		["--import", "tsx", "src/seed.ts", ...args],
		{ cwd: root, encoding: "utf8" },
	);
	return { code: result.status, output: result.stdout + result.stderr };
}

describe("pnpm seed", () => {
	it("checks the real data files, says what they hold, and exits with code 0", () => {
		const { code, output } = seed();

		expect(code).toBe(0);
		expect(output).toContain(
			"The data files are valid: 100 skills, 21 prerequisites, 8 roles and 503 tasks",
		);
	}, 20_000);

	it("exits with code 1, naming the file and the problem, for a broken data file", () => {
		const dir = mkdtempSync(join(tmpdir(), "skillpath-seed-"));
		dirs.push(dir);
		for (const file of [
			"skills.json",
			"roles.json",
			"prereqs.json",
			"estimates.json",
			"tasks.json",
		]) {
			copyFileSync(join(defaultDataDir, file), join(dir, file));
		}
		writeFileSync(join(dir, "roles.json"), "{ not json");

		const { code, output } = seed(dir);

		expect(code).toBe(1);
		expect(output).toContain("roles.json is not valid JSON");
		expect(output).not.toContain("The data files are valid");
	}, 20_000);
});
