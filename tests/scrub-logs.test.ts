import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// pnpm scrub-logs runs scripts/scrub-logs.ts: these tests run it the same way,
// in a child process, with a made-up home folder and log folder.

const root = fileURLToPath(new URL("..", import.meta.url));
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "skillpath-scrub-"));
	dirs.push(dir);
	return dir;
}

function scrub(home: string, ...args: string[]) {
	const result = spawnSync(
		process.execPath,
		["--import", "tsx", "scripts/scrub-logs.ts", ...args],
		{
			cwd: root,
			encoding: "utf8",
			env: { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: "1" },
		},
	);
	return { code: result.status, output: result.stdout + result.stderr };
}

describe("pnpm scrub-logs", () => {
	it("copies every .jsonl file, scrubbed, keeps the folders, and skips other files", () => {
		const home = tempDir();
		const logs = join(home, "logs");
		const out = join(home, "out");
		mkdirSync(join(logs, "session", "subagents"), { recursive: true });
		const entry = {
			cwd: `${home}/projects/demo`,
			accountUuid: "0f8e7d6c-5b4a-4321-9876-0123456789ab",
			log: { hostname: hostname(), msg: "Server listening" },
			output: "ANTHROPIC_API_KEY=sk-ant-api03-AbCdEfGhIjKlMnOp",
		};
		writeFileSync(join(logs, "a.jsonl"), `${JSON.stringify(entry)}\n`);
		writeFileSync(
			join(logs, "session", "subagents", "b.jsonl"),
			`${JSON.stringify({ n: 1 })}\n${JSON.stringify({ n: 2 })}\n`,
		);
		writeFileSync(join(logs, "session", "notes.txt"), "not a log");

		const { code, output } = scrub(home, logs, out);

		expect(code).toBe(0);
		expect(output).toContain("a.jsonl: 1 lines");
		expect(output).toContain("b.jsonl: 2 lines");
		expect(JSON.parse(readFileSync(join(out, "a.jsonl"), "utf8"))).toEqual({
			cwd: "<redacted>/projects/demo",
			accountUuid: "<redacted>",
			log: { hostname: "<redacted>", msg: "Server listening" },
			output: "ANTHROPIC_API_KEY=<redacted>",
		});
		expect(
			readFileSync(join(out, "session", "subagents", "b.jsonl"), "utf8"),
		).toBe('{"n":1}\n{"n":2}\n');
		expect(existsSync(join(out, "session", "notes.txt"))).toBe(false);
	}, 20_000);

	it("writes no file it cannot read as a log, names it, and exits with code 1", () => {
		const home = tempDir();
		const logs = join(home, "logs");
		const out = join(home, "out");
		mkdirSync(logs);
		writeFileSync(join(logs, "a.jsonl"), "{ broken\n");

		const { code, output } = scrub(home, logs, out);

		expect(code).toBe(1);
		expect(output).toContain("a.jsonl: not written, line 1 is not valid JSON");
		expect(existsSync(join(out, "a.jsonl"))).toBe(false);
	}, 20_000);

	it("exits with code 1 when the log folder has no .jsonl files", () => {
		const home = tempDir();

		const { code, output } = scrub(home, home, join(home, "out"));

		expect(code).toBe(1);
		expect(output).toContain("no .jsonl files in the log folder");
	}, 20_000);
});
