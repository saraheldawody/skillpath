import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";

// Settings read from env variables at start-up (D12). A missing API key turns
// AI off; any other bad value stops start-up and names the variable.

export const llmProviders = ["anthropic"] as const;

/** Failures LLM_FAULT can fake, to show that every AI feature falls back. */
export const llmFaults = [
	"timeout",
	"malformed",
	"down",
	"rate-limit",
] as const;

export const defaultModel = "claude-opus-5-5";
export const defaultTimeoutMs = 15_000;
const maxTimeoutMs = 600_000;
/** The most AI calls in an hour, for the whole app (D43). A coach answer counts as its 5 steps. */
export const defaultMaxCallsPerHour = 100;
const maxCallsPerHourLimit = 100_000;
export const defaultPort = 3000;
const maxPort = 65_535;
export const defaultDbFile = "./skillpath.db";

export type LlmFault = (typeof llmFaults)[number];

/** A value that never shows up in logs, JSON or strings. Only the LLM client should call reveal(). */
export type Secret = { readonly reveal: () => string };

export type LlmConfig = {
	readonly provider: (typeof llmProviders)[number];
	readonly model: string;
	readonly timeoutMs: number;
	/** Past this many AI calls in the last hour, calls fail as over-budget (D43). */
	readonly maxCallsPerHour: number;
	readonly fault: LlmFault | undefined;
	/** No key means AI off: every AI feature uses its non-LLM fallback. */
	readonly apiKey: Secret | undefined;
};

export type ServerConfig = {
	/** The port to listen on; 0 asks the system for any free port. */
	readonly port: number;
	/** The SQLite file, created if it is missing. */
	readonly dbFile: string;
};

export type Config = { readonly llm: LlmConfig; readonly server: ServerConfig };

/** Bad settings, one line per variable. It never repeats a value, so a key typed into the wrong variable stays hidden. */
export class ConfigError extends Error {
	readonly problems: readonly string[];

	constructor(problems: readonly string[]) {
		const count = `${problems.length} ${problems.length === 1 ? "problem" : "problems"}`;
		super(
			`Invalid settings (${count}):\n${problems.map((p) => `- ${p}`).join("\n")}`,
		);
		this.name = "ConfigError";
		this.problems = problems;
	}
}

const hidden = "[hidden]";

export function secret(value: string): Secret {
	return Object.freeze({
		reveal: () => value,
		toJSON: () => hidden,
		toString: () => hidden,
		[Symbol.for("nodejs.util.inspect.custom")]: () => hidden,
	});
}

/** Blank counts as unset, because .env.example ships with empty values. */
const blankIsUnset = (value: unknown): unknown =>
	typeof value === "string" && value.trim() === "" ? undefined : value;

const oneOf = (values: readonly string[]) =>
	`must be one of: ${values.join(", ")}`;
const timeoutRule = `must be a whole number of milliseconds from 1 to ${maxTimeoutMs}`;
const callsRule = `must be a whole number from 1 to ${maxCallsPerHourLimit}`;
const portRule = `must be a whole number from 0 to ${maxPort}`;

/** A whole number from min to max, written in an env variable. */
const wholeNumber = (
	[min, max]: readonly [number, number],
	rule: string,
	fallback: number,
) =>
	z
		.string()
		.trim()
		.regex(/^\d+$/, { error: rule })
		.transform(Number)
		.pipe(z.number().int().min(min, { error: rule }).max(max, { error: rule }))
		.default(fallback);

const envSchema = z.object({
	LLM_PROVIDER: z.preprocess(
		blankIsUnset,
		z.enum(llmProviders, { error: oneOf(llmProviders) }).default("anthropic"),
	),
	LLM_MODEL: z.preprocess(
		blankIsUnset,
		z.string().trim().default(defaultModel),
	),
	ANTHROPIC_API_KEY: z.preprocess(blankIsUnset, z.string().trim().optional()),
	LLM_TIMEOUT_MS: z.preprocess(
		blankIsUnset,
		wholeNumber([1, maxTimeoutMs], timeoutRule, defaultTimeoutMs),
	),
	LLM_MAX_CALLS_PER_HOUR: z.preprocess(
		blankIsUnset,
		wholeNumber([1, maxCallsPerHourLimit], callsRule, defaultMaxCallsPerHour),
	),
	LLM_FAULT: z.preprocess(
		blankIsUnset,
		z
			.enum(llmFaults, { error: `${oneOf(llmFaults)}, or blank for none` })
			.optional(),
	),
	PORT: z.preprocess(
		blankIsUnset,
		wholeNumber([0, maxPort], portRule, defaultPort),
	),
	DB_FILE: z.preprocess(blankIsUnset, z.string().trim().default(defaultDbFile)),
});

/** Reads the settings from env variables, such as process.env. Throws ConfigError for a bad value. */
export function loadConfig(
	env: Readonly<Record<string, string | undefined>>,
): Config {
	const parsed = envSchema.safeParse(env);
	if (!parsed.success) {
		throw new ConfigError(
			parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`),
		);
	}
	const settings = parsed.data;
	return {
		llm: {
			provider: settings.LLM_PROVIDER,
			model: settings.LLM_MODEL,
			timeoutMs: settings.LLM_TIMEOUT_MS,
			maxCallsPerHour: settings.LLM_MAX_CALLS_PER_HOUR,
			fault: settings.LLM_FAULT,
			apiKey:
				settings.ANTHROPIC_API_KEY === undefined
					? undefined
					: secret(settings.ANTHROPIC_API_KEY),
		},
		server: { port: settings.PORT, dbFile: settings.DB_FILE },
	};
}

/**
 * "on" when a key is set and no LLM_FAULT makes every call fail, for the
 * page's badge (D32). The badge then follows each answer's meta.
 */
export function aiStatus(
	llm: Pick<LlmConfig, "apiKey" | "fault">,
): "on" | "off" {
	return llm.apiKey !== undefined && llm.fault === undefined ? "on" : "off";
}

/** Says once, at start-up, whether AI is on, with which model and fault. Never logs the key. */
export function logLlmConfig(
	log: Pick<FastifyBaseLogger, "info" | "warn">,
	llm: LlmConfig,
): void {
	if (llm.apiKey === undefined) {
		log.warn(
			"AI off: ANTHROPIC_API_KEY is not set, so AI features use their non-LLM fallbacks",
		);
		return;
	}
	const settings = {
		provider: llm.provider,
		model: llm.model,
		timeoutMs: llm.timeoutMs,
		maxCallsPerHour: llm.maxCallsPerHour,
	};
	if (llm.fault === undefined) {
		log.info(settings, "AI on");
	} else {
		log.warn(
			{ ...settings, fault: llm.fault },
			`AI on, but LLM_FAULT=${llm.fault} makes every LLM call fail on purpose`,
		);
	}
}
