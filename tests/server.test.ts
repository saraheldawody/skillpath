import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../src/db/client.js";
import { getProfile } from "../src/db/profiles.js";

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

// Blank means unset (D12), so LLM settings from the shell running the tests don't leak in.
const noLlmSettings = {
	ANTHROPIC_API_KEY: "",
	LLM_PROVIDER: "",
	LLM_MODEL: "",
	LLM_TIMEOUT_MS: "",
	LLM_MAX_CALLS_PER_HOUR: "",
	LLM_FAULT: "",
};

// Not a real key: the tests only check that this text never shows up.
const fakeKey = "sk-test-not-a-real-key-123";

/** Starts src/server.ts, unable to reach the network, and collects everything it prints. */
function start(env: Record<string, string>) {
	const proc = spawn(
		process.execPath,
		["--import", "tsx", "--import", "./tests/no-network.ts", "src/server.ts"],
		{
			cwd: root,
			env: { ...process.env, ...noLlmSettings, ...env },
		},
	);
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

/** Waits until the server listens and returns its URL; fails if it exits first. */
function listening(server: ReturnType<typeof start>): Promise<string> {
	return new Promise<string>((resolve, reject) => {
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
}

const count = (text: string, part: string) => text.split(part).length - 1;

describe("server", () => {
	it("starts, creates the database file and answers requests", async () => {
		const dbFile = join(dir, "skillpath.db");
		const server = start({ PORT: "0", DB_FILE: dbFile });

		const url = await listening(server);
		const res = await fetch(`${url}/health`);

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ status: "ok" });
		expect(existsSync(dbFile)).toBe(true);
		expect(server.output()).toContain("Data files loaded and database ready");
	}, 20_000);

	it("exits with code 1 for a bad PORT, naming it, before opening the database", async () => {
		const dbFile = join(dir, "x.db");
		const server = start({ PORT: "80a", DB_FILE: dbFile });

		expect(await server.exited).toBe(1);
		expect(server.output()).toContain(
			"- PORT must be a whole number from 0 to 65535",
		);
		expect(existsSync(dbFile)).toBe(false);
	}, 20_000);

	it.each(["SIGINT", "SIGTERM"] as const)(
		"on %s, closes the app and the database, keeping the saved data, and exits with code 0",
		async (signal) => {
			const dbFile = join(dir, "x.db");
			const server = start({ PORT: "0", DB_FILE: dbFile });
			const url = await listening(server);
			const created = await fetch(`${url}/profiles`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					name: "Sam",
					yearsOfExperience: 1,
					weeklyHours: 10,
					skills: [],
					goal: { kind: "stack", skillIds: [13] },
				}),
			});
			const { id } = (await created.json()) as { id: string };

			server.proc.kill(signal);

			expect(await server.exited).toBe(0);
			expect(server.output()).toContain(
				`"signal":"${signal}","msg":"Closing: finishing open requests"`,
			);
			expect(server.output()).toContain('"msg":"Closed"');
			const db = openDatabase(dbFile);
			expect(getProfile(db, id)?.name).toBe("Sam");
			db.$client.close();
		},
		20_000,
	);

	it("finishes an open request before it exits on a signal", async () => {
		// With LLM_FAULT=timeout, the resilient client waits about 0.5 s and
		// 1.5 s between tries (D17), so this request takes about 2 s.
		const server = start({
			PORT: "0",
			DB_FILE: join(dir, "x.db"),
			ANTHROPIC_API_KEY: fakeKey,
			LLM_FAULT: "timeout",
		});
		const url = await listening(server);
		const slow = fetch(`${url}/goals/understand`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: "A RAG chatbot in Python" }),
		});
		await vi.waitFor(() =>
			expect(server.output()).toContain("incoming request"),
		);

		server.proc.kill("SIGTERM");

		const res = await slow;
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ meta: { source: "fallback" } });
		expect(await server.exited).toBe(0);
	}, 20_000);

	it("exits with code 1 and says why when the database cannot be opened", async () => {
		const server = start({ DB_FILE: join(dir, "no-such-folder", "x.db") });

		expect(await server.exited).toBe(1);
		expect(server.output()).toContain("directory does not exist");
	}, 20_000);
});

describe("server LLM settings (D12)", () => {
	it("starts in AI off mode without an API key, and says so once", async () => {
		const server = start({ PORT: "0", DB_FILE: join(dir, "x.db") });

		const url = await listening(server);

		expect(count(server.output(), "AI off: ANTHROPIC_API_KEY is not set")).toBe(
			1,
		);
		// The page's badge starts from this (D32).
		expect(await (await fetch(`${url}/status`)).json()).toEqual({ ai: "off" });
	}, 20_000);

	it("starts in AI on mode with a key, and never prints the key", async () => {
		const server = start({
			PORT: "0",
			DB_FILE: join(dir, "x.db"),
			ANTHROPIC_API_KEY: fakeKey,
		});

		const url = await listening(server);

		expect(count(server.output(), '"msg":"AI on"')).toBe(1);
		expect(await (await fetch(`${url}/status`)).json()).toEqual({ ai: "on" });
		expect(server.output()).toContain('"model":"claude-opus-5-5"');
		expect(server.output()).not.toContain(fakeKey);
	}, 20_000);

	it("exits with code 1, naming each bad setting, without printing the key", async () => {
		const server = start({
			DB_FILE: join(dir, "x.db"),
			ANTHROPIC_API_KEY: fakeKey,
			LLM_FAULT: "timout",
			LLM_TIMEOUT_MS: "15s",
		});

		expect(await server.exited).toBe(1);
		expect(server.output()).toContain("Invalid settings (2 problems)");
		expect(server.output()).toContain("- LLM_FAULT must be one of:");
		expect(server.output()).toContain(
			"- LLM_TIMEOUT_MS must be a whole number",
		);
		expect(server.output()).not.toContain(fakeKey);
		expect(existsSync(join(dir, "x.db"))).toBe(false);
	}, 20_000);
});

describe("server with LLM_FAULT (step 3.9)", () => {
	// The stack the server builds: a key plus LLM_FAULT picks the fault client
	// (D15), wrapped in the resilient client (D17), behind real HTTP. malformed
	// is the fault that fails without waiting between retries.
	it("answers an AI route with a fallback, after one repair try, with LLM_FAULT=malformed", async () => {
		const server = start({
			PORT: "0",
			DB_FILE: join(dir, "x.db"),
			ANTHROPIC_API_KEY: fakeKey,
			LLM_FAULT: "malformed",
		});
		const url = await listening(server);
		// Every call fails, so the badge starts at off (D32).
		expect(await (await fetch(`${url}/status`)).json()).toEqual({ ai: "off" });

		const res = await fetch(`${url}/goals/understand`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ text: "A RAG chatbot in Python" }),
		});

		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			skills: [{ skillName: "RAG" }, { skillName: "Python" }],
			meta: { source: "fallback" },
		});
		// The log line can reach this process just after the answer does.
		await vi.waitFor(() =>
			expect(server.output()).toMatch(
				/"feature":"goal-skills","ms":\d+,"attempts":2,"result":"invalid-output"/,
			),
		);
		expect(server.output()).not.toContain(fakeKey);
	}, 20_000);
});
