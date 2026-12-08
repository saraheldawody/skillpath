import { readFileSync } from "node:fs";
import { inspect, parseEnv } from "node:util";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import {
	aiStatus,
	ConfigError,
	defaultDbFile,
	defaultMaxCallsPerHour,
	defaultModel,
	defaultPort,
	defaultTimeoutMs,
	type LlmConfig,
	llmFaults,
	loadConfig,
	logLlmConfig,
	secret,
} from "../src/config.js";

const timeoutRule = "must be a whole number of milliseconds from 1 to 600000";
const callsRule = "must be a whole number from 1 to 100000";
const portRule = "must be a whole number from 0 to 65535";

// Not a real key: the tests only check that this text never shows up.
const fakeKey = "sk-test-not-a-real-key-123";

/** loadConfig's ConfigError, or a failed test if it did not throw one. */
function problemsWith(env: Record<string, string>): ConfigError {
	try {
		loadConfig(env);
	} catch (err) {
		if (err instanceof ConfigError) return err;
		throw err;
	}
	throw new Error("expected a ConfigError");
}

describe("loadConfig", () => {
	it("uses the defaults, with AI off, when nothing is set", () => {
		expect(loadConfig({}).llm).toEqual({
			provider: "anthropic",
			model: defaultModel,
			timeoutMs: defaultTimeoutMs,
			maxCallsPerHour: defaultMaxCallsPerHour,
			fault: undefined,
			apiKey: undefined,
		});
		expect(defaultModel).toBe("claude-opus-5-5");
		expect(defaultTimeoutMs).toBe(15_000);
		expect(defaultMaxCallsPerHour).toBe(100);
		expect(loadConfig({}).server).toEqual({
			port: defaultPort,
			dbFile: defaultDbFile,
		});
		expect(defaultPort).toBe(3000);
		expect(defaultDbFile).toBe("./skillpath.db");
	});

	it("treats blank values as unset, as in .env.example", () => {
		const blank = {
			LLM_PROVIDER: "",
			LLM_MODEL: "  ",
			ANTHROPIC_API_KEY: " ",
			LLM_TIMEOUT_MS: "",
			LLM_MAX_CALLS_PER_HOUR: " ",
			LLM_FAULT: "",
			PORT: "",
			DB_FILE: " ",
		};

		expect(loadConfig(blank)).toEqual(loadConfig({}));
	});

	it("reads every setting, trimming spaces", () => {
		const { llm, server } = loadConfig({
			LLM_PROVIDER: "anthropic",
			LLM_MODEL: " claude-sonnet-5-5 ",
			ANTHROPIC_API_KEY: ` ${fakeKey}\n`,
			LLM_TIMEOUT_MS: " 2500 ",
			LLM_MAX_CALLS_PER_HOUR: " 40 ",
			LLM_FAULT: "rate-limit",
			PORT: " 8080 ",
			DB_FILE: " data/app.db ",
		});

		expect(llm).toMatchObject({
			provider: "anthropic",
			model: "claude-sonnet-5-5",
			timeoutMs: 2500,
			maxCallsPerHour: 40,
			fault: "rate-limit",
		});
		expect(llm.apiKey?.reveal()).toBe(fakeKey);
		expect(server).toEqual({ port: 8080, dbFile: "data/app.db" });
	});

	it.each(llmFaults)("accepts LLM_FAULT=%s", (fault) => {
		expect(loadConfig({ LLM_FAULT: fault }).llm.fault).toBe(fault);
	});

	it("accepts the timeout limits, 1 and 600000 ms", () => {
		expect(loadConfig({ LLM_TIMEOUT_MS: "1" }).llm.timeoutMs).toBe(1);
		expect(loadConfig({ LLM_TIMEOUT_MS: "600000" }).llm.timeoutMs).toBe(
			600_000,
		);
	});

	it("accepts the hourly cap's limits, 1 and 100000 calls (D43)", () => {
		const cap = (value: string) =>
			loadConfig({ LLM_MAX_CALLS_PER_HOUR: value }).llm.maxCallsPerHour;

		expect(cap("1")).toBe(1);
		expect(cap("100000")).toBe(100_000);
	});

	it("accepts the port's limits, 0 for any free port and 65535", () => {
		expect(loadConfig({ PORT: "0" }).server.port).toBe(0);
		expect(loadConfig({ PORT: "65535" }).server.port).toBe(65_535);
	});

	it("loads the starter .env.example as it is, with AI off", () => {
		const example = parseEnv(
			readFileSync(new URL("../.env.example", import.meta.url), "utf8"),
		);

		expect(loadConfig(example)).toEqual(loadConfig({}));
	});

	it("ignores other env variables", () => {
		expect(loadConfig({ PATH: "/usr/bin", HOME: "/home/x" })).toEqual(
			loadConfig({}),
		);
	});
});

describe("loadConfig with a bad value (D12: refuse to start)", () => {
	it.each([
		[
			"LLM_FAULT",
			"timout",
			"must be one of: timeout, malformed, down, rate-limit",
		],
		["LLM_PROVIDER", "openai", "must be one of: anthropic"],
		["LLM_TIMEOUT_MS", "15s", timeoutRule],
		["LLM_TIMEOUT_MS", "0", timeoutRule],
		["LLM_TIMEOUT_MS", "-5", timeoutRule],
		["LLM_TIMEOUT_MS", "1.5", timeoutRule],
		["LLM_TIMEOUT_MS", "1e3", timeoutRule],
		["LLM_TIMEOUT_MS", "600001", timeoutRule],
		["LLM_MAX_CALLS_PER_HOUR", "lots", callsRule],
		["LLM_MAX_CALLS_PER_HOUR", "0", callsRule],
		["LLM_MAX_CALLS_PER_HOUR", "-1", callsRule],
		["LLM_MAX_CALLS_PER_HOUR", "2.5", callsRule],
		["LLM_MAX_CALLS_PER_HOUR", "100001", callsRule],
		["PORT", "http", portRule],
		["PORT", "-1", portRule],
		["PORT", "80.5", portRule],
		["PORT", "65536", portRule],
	])("rejects %s=%s, naming the variable and the rule", (name, value, rule) => {
		const error = problemsWith({ [name]: value });

		expect(error.problems).toHaveLength(1);
		expect(error.problems[0]).toContain(`${name} ${rule}`);
	});

	it("lists every bad variable at once", () => {
		const error = problemsWith({
			LLM_FAULT: "timout",
			LLM_TIMEOUT_MS: "15s",
			LLM_PROVIDER: "openai",
		});

		expect(error.problems.map((p) => p.split(" ")[0])).toEqual([
			"LLM_PROVIDER",
			"LLM_TIMEOUT_MS",
			"LLM_FAULT",
		]);
		expect(error.message).toMatch(/^Invalid settings \(3 problems\):\n- /);
	});

	it("never repeats a value, so a key in the wrong variable stays hidden", () => {
		const error = problemsWith({
			ANTHROPIC_API_KEY: fakeKey,
			LLM_FAULT: fakeKey,
			LLM_TIMEOUT_MS: fakeKey,
		});

		expect(error.message).not.toContain(fakeKey);
		expect(error.message).not.toContain("sk-test");
	});
});

describe("the API key", () => {
	const config = loadConfig({ ANTHROPIC_API_KEY: fakeKey });

	it("is hidden in JSON, strings and inspect", () => {
		expect(JSON.stringify(config)).not.toContain(fakeKey);
		expect(JSON.stringify(config)).toContain('"apiKey":"[hidden]"');
		expect(String(config.llm.apiKey)).toBe("[hidden]");
		expect(`${config.llm.apiKey}`).toBe("[hidden]");
		expect(inspect(config, { depth: null })).not.toContain(fakeKey);
	});

	it("is hidden when the whole config goes through Fastify's logger", () => {
		const lines: string[] = [];
		const app = Fastify({
			logger: { stream: { write: (line: string) => lines.push(line) } },
		});

		app.log.info({ config }, "config");

		expect(lines).toHaveLength(1);
		expect(lines[0]).not.toContain(fakeKey);
		expect(lines[0]).toContain("[hidden]");
	});

	it("is kept in a closure, not in a property, and cannot be changed", () => {
		const key = secret(fakeKey);

		expect(Object.values(key)).not.toContain(fakeKey);
		expect(JSON.stringify(Object.entries(key))).not.toContain(fakeKey);
		expect(inspect(key)).toBe("[hidden]");
		expect(Object.isFrozen(key)).toBe(true);
	});
});

describe("aiStatus (D32)", () => {
	const llm = (env: Record<string, string>): LlmConfig => loadConfig(env).llm;

	it("is on when a key is set", () => {
		expect(aiStatus(llm({ ANTHROPIC_API_KEY: fakeKey }))).toBe("on");
	});

	it("is off without a key", () => {
		expect(aiStatus(llm({}))).toBe("off");
	});

	it.each(llmFaults)(
		"is off when LLM_FAULT=%s makes every call fail",
		(fault) => {
			expect(
				aiStatus(llm({ ANTHROPIC_API_KEY: fakeKey, LLM_FAULT: fault })),
			).toBe("off");
		},
	);
});

describe("logLlmConfig", () => {
	type Call = { level: "info" | "warn"; args: unknown[] };

	/** A logger that records each call instead of printing it. */
	function recorder() {
		const calls: Call[] = [];
		const log = {
			info: (...args: unknown[]) => calls.push({ level: "info", args }),
			warn: (...args: unknown[]) => calls.push({ level: "warn", args }),
		};
		return { calls, log };
	}
	const llm = (env: Record<string, string>): LlmConfig => loadConfig(env).llm;

	it("says once that AI is off when there is no key", () => {
		const { calls, log } = recorder();

		logLlmConfig(log, llm({}));

		expect(calls).toEqual([
			{
				level: "warn",
				args: [
					"AI off: ANTHROPIC_API_KEY is not set, so AI features use their non-LLM fallbacks",
				],
			},
		]);
	});

	it("says once that AI is on, with the model, but not the key", () => {
		const { calls, log } = recorder();

		logLlmConfig(log, llm({ ANTHROPIC_API_KEY: fakeKey }));

		expect(calls).toEqual([
			{
				level: "info",
				args: [
					{
						provider: "anthropic",
						model: defaultModel,
						timeoutMs: 15_000,
						maxCallsPerHour: 100,
					},
					"AI on",
				],
			},
		]);
		expect(JSON.stringify(calls)).not.toContain(fakeKey);
	});

	it("warns once when LLM_FAULT makes every call fail", () => {
		const { calls, log } = recorder();

		logLlmConfig(
			log,
			llm({ ANTHROPIC_API_KEY: fakeKey, LLM_FAULT: "timeout" }),
		);

		expect(calls).toHaveLength(1);
		expect(calls[0]?.level).toBe("warn");
		expect(calls[0]?.args[1]).toBe(
			"AI on, but LLM_FAULT=timeout makes every LLM call fail on purpose",
		);
		expect(JSON.stringify(calls)).not.toContain(fakeKey);
	});
});
