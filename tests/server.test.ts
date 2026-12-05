import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// These tests start the real entry point in a child process, so they cover
// what app.inject() cannot: reading PORT and DB_FILE, opening the file, listen().

const root = fileURLToPath(new URL("..", import.meta.url));
let dir: string;
let child: ChildProcess | undefined;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "skillpath-server-"));
});

afterEach(() => {
	child?.kill();
	child = undefined;
	rmSync(dir, { recursive: true, force: true });
});

/** Starts src/server.ts and collects everything it prints. */
function start(env: Record<string, string>) {
	const proc = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
		cwd: root,
		env: { ...process.env, ...env },
	});
	child = proc;
	let output = "";
	proc.stdout.setEncoding("utf8");
	proc.stderr.setEncoding("utf8");
	proc.stdout.on("data", (chunk: string) => {
		output += chunk;
	});
	proc.stderr.on("data", (chunk: string) => {
		output += chunk;
	});
	const exited = new Promise<number | null>((resolve) => {
		proc.on("exit", (code) => resolve(code));
	});
	return { proc, exited, output: () => output };
}

describe("server", () => {
	it("starts, creates the database file and answers requests", async () => {
		const dbFile = join(dir, "skillpath.db");
		const server = start({ PORT: "0", DB_FILE: dbFile });

		const url = await new Promise<string>((resolve, reject) => {
			server.proc.stdout?.on("data", () => {
				const match = /Server listening at (http:\/\/[^"\s]+)/.exec(
					server.output(),
				);
				if (match?.[1] !== undefined) resolve(match[1]);
			});
			server.proc.on("exit", () =>
				reject(new Error(`server exited early:\n${server.output()}`)),
			);
		});
		const res = await fetch(`${url}/health`);

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ status: "ok" });
		expect(existsSync(dbFile)).toBe(true);
		expect(server.output()).toContain("Data files loaded and database ready");
	}, 20_000);

	it("exits with code 1 and says why when the database cannot be opened", async () => {
		const server = start({ DB_FILE: join(dir, "no-such-folder", "x.db") });

		expect(await server.exited).toBe(1);
		expect(server.output()).toContain("directory does not exist");
	}, 20_000);
});
