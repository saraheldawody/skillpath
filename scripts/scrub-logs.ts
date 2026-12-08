import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { dirname, join } from "node:path";
import {
	personalValues,
	projectLogDir,
	type ScrubResult,
	scrubLog,
} from "./redact.js";

// pnpm scrub-logs: copies this project's Claude Code session logs (.jsonl
// files) into agent-logs/. Personal values and secrets become <redacted>;
// images and encrypted thinking become <removed>. The personal values (home
// folder, username, git name and email, git remote owner, hostname) are read
// from this machine and git at run time, so the repo never holds them. A file
// that still holds one after scrubbing is not written, and the exit code is 1.
// Two optional arguments: the log folder to read and the folder to write.

function git(...args: string[]): string {
	try {
		return execFileSync("git", args, {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
	} catch {
		return "";
	}
}

try {
	const source =
		process.argv[2] ??
		join(homedir(), ".claude", "projects", projectLogDir(process.cwd()));
	const target = process.argv[3] ?? "agent-logs";
	const personal = personalValues({
		home: homedir(),
		username: userInfo().username,
		hostname: hostname(),
		gitName: git("config", "--get", "user.name"),
		gitEmail: git("config", "--get", "user.email"),
		remoteUrl: git("remote", "get-url", "origin"),
	});

	const files = readdirSync(source, { recursive: true, encoding: "utf8" })
		.filter((file) => file.endsWith(".jsonl"))
		.sort();
	if (files.length === 0) throw new Error("no .jsonl files in the log folder");

	for (const file of files) {
		const text = readFileSync(join(source, file), "utf8");
		let result: ScrubResult;
		try {
			result = scrubLog(text, personal);
		} catch (err) {
			console.error(
				`${file}: not written, ${String(err instanceof Error ? err.message : err)}`,
			);
			process.exitCode = 1;
			continue;
		}
		if (result.leaks.length > 0) {
			console.error(
				`${file}: not written, it still holds: ${result.leaks.join(", ")}`,
			);
			process.exitCode = 1;
			continue;
		}
		const out = join(target, file);
		mkdirSync(dirname(out), { recursive: true });
		writeFileSync(out, result.text);
		const mb = (Buffer.byteLength(result.text) / 1e6).toFixed(1);
		console.log(`${out}: ${result.lines} lines, ${mb} MB`);
	}
} catch (err) {
	console.error(err instanceof Error ? err.message : err);
	process.exitCode = 1;
}
