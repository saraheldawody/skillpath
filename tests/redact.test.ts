import { describe, expect, it } from "vitest";
import {
	findLeaks,
	type Personal,
	personalValues,
	projectLogDir,
	redacted,
	redactText,
	remoteOwner,
	removed,
	scrubLog,
} from "../scripts/redact.js";

// Made-up person and machine: the real values are read only at run time.
const alex: Personal = personalValues({
	home: "/home/alex",
	username: "alex",
	hostname: "tech",
	gitName: "Alex Rivera",
	gitEmail: "alex.rivera@mail.invalid",
	remoteUrl: "git@github.com:arivera/skillpath.git",
});

const uuid = "0f8e7d6c-5b4a-4321-9876-0123456789ab";
const org = "9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b";
/** A turn key is the id of the message that starts the turn, not an account id. */
const turn = "1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d";

function lines(text: string): unknown[] {
	return text
		.trim()
		.split("\n")
		.map((line): unknown => JSON.parse(line));
}

function log(...entries: unknown[]): string {
	return entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
}

describe("projectLogDir", () => {
	it("turns every character but letters and digits into -, as Claude Code names log folders", () => {
		expect(projectLogDir("/home/alex/projects/skill_path.v2")).toBe(
			"-home-alex-projects-skill-path-v2",
		);
	});
});

describe("remoteOwner", () => {
	it("reads the owner from SSH and HTTPS remote URLs", () => {
		expect(remoteOwner("git@github.com:arivera/skillpath.git")).toBe("arivera");
		expect(remoteOwner("https://github.com/arivera/skillpath.git\n")).toBe(
			"arivera",
		);
		expect(remoteOwner("https://github.com/arivera/skillpath")).toBe("arivera");
		expect(remoteOwner("")).toBeUndefined();
	});
});

describe("personalValues", () => {
	it("lists the home folder, username, email and its name, the full name, each name part and the remote owner", () => {
		expect(alex.values.map((v) => [v.label, v.value])).toEqual([
			["home folder", "/home/alex"],
			["username", "alex"],
			["email", "alex.rivera@mail.invalid"],
			["email", "alex.rivera"],
			["name", "Alex Rivera"],
			["name", "Alex"],
			["name", "Rivera"],
			["git remote owner", "arivera"],
		]);
		expect(alex.hostname).toBe("tech");
	});

	it("leaves out values too short to replace safely and facts git could not give", () => {
		const few = personalValues({
			home: "/",
			username: "al",
			hostname: "",
			gitName: "Al Li",
			gitEmail: "",
			remoteUrl: "",
		});

		expect(few.values).toEqual([{ label: "name", value: "Al Li" }]);
		expect(few.hostname).toBeUndefined();
	});
});

describe("redactText", () => {
	it("replaces the home folder whole, and the username inside a log folder name", () => {
		expect(
			redactText(
				"cd /home/alex/projects/skillpath && ls ~/.claude/projects/-home-alex-projects-skillpath",
				alex,
			),
		).toBe(
			`cd ${redacted}/projects/skillpath && ls ~/.claude/projects/-home-${redacted}-projects-skillpath`,
		);
	});

	it("replaces the name in any case", () => {
		expect(redactText("Git user: ALEX RIVERA. TODO(Alex), rivera", alex)).toBe(
			`Git user: ${redacted}. TODO(${redacted}), ${redacted}`,
		);
	});

	it("replaces every email address but example, Anthropic noreply and git@github.com ones, and keeps package versions", () => {
		expect(
			redactText(
				"alex.rivera@mail.invalid, someone@else.org, a@b.example.com, noreply@anthropic.com, git@github.com:x/y, vitest@5.1.2, @fastify/static",
				alex,
			),
		).toBe(
			`${redacted}, ${redacted}, a@b.example.com, noreply@anthropic.com, git@github.com:x/y, vitest@5.1.2, @fastify/static`,
		);
	});

	it("replaces API keys and tokens, but not words that end in sk-", () => {
		const text = [
			"key sk-ant-api03-AbCdEfGhIjKlMnOp_qr",
			"ghp_abcdefghijklmnopqrstuvwxyz0123",
			"Authorization: Bearer abcdefghijklmnopqrstuvwxyz.0123",
			"ANTHROPIC_API_KEY=abcdefgh12345 pnpm dev",
			"env ANTHROPIC_API_KEY= LLM_FAULT=down pnpm dev",
			"task-list risk-free sk-short",
		].join("\n");

		expect(redactText(text, alex)).toBe(
			[
				`key ${redacted}`,
				redacted,
				`Authorization: Bearer ${redacted}`,
				`ANTHROPIC_API_KEY=${redacted} pnpm dev`,
				"env ANTHROPIC_API_KEY= LLM_FAULT=down pnpm dev",
				"task-list risk-free sk-short",
			].join("\n"),
		);
	});

	it("replaces the hostname only where it names the machine", () => {
		expect(
			redactText(
				'{"pid":1,"hostname":"tech"} {\\"hostname\\":\\"tech\\"} alex@tech:~/projects$ technical tech @technology',
				alex,
			),
		).toBe(
			`{"pid":1,"hostname":"${redacted}"} {\\"hostname\\":\\"${redacted}\\"} ${redacted}@${redacted}:~/projects$ technical tech @technology`,
		);
	});
});

describe("scrubLog", () => {
	it("replaces account fields in place, and their ids and emails wherever else they appear, but keeps message ids", () => {
		const result = scrubLog(
			log(
				{
					accountUuid: uuid,
					organizationUuid: uuid,
					account: "a".repeat(64),
					attachment: { context: { userEmail: "s.other92@mail.invalid" } },
					compactMetadata: {
						preCompactOrganizations: [{ uuid: org, name: "Personal" }],
					},
					credential: "login",
					turnAttributionKey: turn,
				},
				{
					message: {
						content: `ids ${uuid} ${org}, ${"A".repeat(64)}, s.other92`,
					},
				},
				{ parentUuid: turn, message: { content: "Personal login" } },
			),
			alex,
		);

		expect(lines(result.text)).toEqual([
			{
				accountUuid: redacted,
				organizationUuid: redacted,
				account: redacted,
				attachment: { context: { userEmail: redacted } },
				compactMetadata: {
					preCompactOrganizations: [{ uuid: redacted, name: redacted }],
				},
				credential: "login",
				turnAttributionKey: turn,
			},
			{
				message: {
					content: `ids ${redacted} ${redacted}, ${redacted}, ${redacted}`,
				},
			},
			{ parentUuid: turn, message: { content: "Personal login" } },
		]);
		expect(result.leaks).toEqual([]);
	});

	it("removes images and thinking signatures, and keeps what they are", () => {
		const image = {
			type: "image",
			source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo" },
		};
		const result = scrubLog(
			log({
				message: {
					content: [
						{ type: "thinking", thinking: "Alex asked", signature: "EqQBCk" },
						{ type: "redacted_thinking", data: "EmwKAh" },
						{ type: "tool_result", content: [image] },
					],
				},
				toolUseResult: { type: "image", file: { base64: "iVBORw0KGgo" } },
			}),
			alex,
		);

		expect(lines(result.text)).toEqual([
			{
				message: {
					content: [
						{
							type: "thinking",
							thinking: `${redacted} asked`,
							signature: removed,
						},
						{ type: "redacted_thinking", data: removed },
						{
							type: "tool_result",
							content: [
								{
									type: "image",
									source: {
										type: "base64",
										media_type: "image/png",
										data: removed,
									},
								},
							],
						},
					],
				},
				toolUseResult: { type: "image", file: { base64: removed } },
			},
		]);
	});

	it("scrubs keys and nested strings, and the hostname in hostname fields", () => {
		const result = scrubLog(
			log({
				cwd: "/home/alex/projects/skillpath",
				readFiles: { "/home/alex/projects/skillpath/README.md": 1 },
				log: { hostname: "tech", msg: "Server listening" },
				output: "alex@tech:~/projects/skillpath$ pnpm dev",
			}),
			alex,
		);

		expect(lines(result.text)).toEqual([
			{
				cwd: `${redacted}/projects/skillpath`,
				readFiles: { [`${redacted}/projects/skillpath/README.md`]: 1 },
				log: { hostname: redacted, msg: "Server listening" },
				output: `${redacted}@${redacted}:~/projects/skillpath$ pnpm dev`,
			},
		]);
	});

	it("keeps one valid JSON line per entry and counts them", () => {
		const result = scrubLog(
			log({ type: "user", n: 1 }, { type: "assistant", n: 2 }),
			alex,
		);

		expect(result.lines).toBe(2);
		expect(result.text).toBe(
			'{"type":"user","n":1}\n{"type":"assistant","n":2}\n',
		);
	});

	it("leaves out a last line cut short while the log is being written", () => {
		const result = scrubLog(`${log({ n: 1 })}{"n":2,"mess`, alex);

		expect(result.lines).toBe(1);
		expect(result.text).toBe('{"n":1}\n');
	});

	it("throws naming the line when a whole line is not JSON", () => {
		expect(() => scrubLog(`${log({ n: 1 })}{ broken\n`, alex)).toThrow(
			"line 2 is not valid JSON",
		);
	});
});

describe("findLeaks", () => {
	it("names what is left by label, never by value", () => {
		expect(
			findLeaks(
				'ALEX said: key sk-ant-api03-AbCdEfGhIjKlMnOp, {"hostname":"tech"}',
				alex.values,
				"tech",
			),
		).toEqual(["username", "name", "secret key or token", "hostname"]);
	});

	it("finds nothing in clean text", () => {
		expect(
			findLeaks(`${redacted}@${redacted}: technical`, alex.values, "tech"),
		).toEqual([]);
	});
});
