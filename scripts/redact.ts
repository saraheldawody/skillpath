// Pure helpers for pnpm scrub-logs (scripts/scrub-logs.ts). They take the
// personal values as input, so the repo never holds them, and they read and
// write nothing.

/** Replaces personal values and secrets. */
export const redacted = "<redacted>";
/** Replaces data a text search cannot check: images and encrypted thinking. */
export const removed = "<removed>";

/** A value to replace wherever it appears, with a label that names it without showing it. */
export type PersonalValue = { label: string; value: string };

export type Personal = {
	values: PersonalValue[];
	/**
	 * Replaced only where it names this machine: in "hostname" fields and in
	 * user@host: prompts. A short hostname is often a common word.
	 */
	hostname: string | undefined;
};

/** What this machine and git say about the person, read at run time. */
export type MachineFacts = {
	home: string;
	username: string;
	hostname: string;
	gitName: string;
	gitEmail: string;
	remoteUrl: string;
};

export type ScrubResult = {
	text: string;
	lines: number;
	/** Labels of personal values or secrets still in the text: empty when it is clean. */
	leaks: string[];
};

/**
 * Keys whose values, at any depth, identify the account. Session, message and
 * turn ids (sessionId, uuid, turnAttributionKey) stay: they link the entries.
 */
export const accountKeys: ReadonlySet<string> = new Set([
	"accountUuid",
	"organizationUuid",
	"account",
	"userEmail",
	"preCompactOrganizations",
]);

/** Shorter values would replace parts of ordinary words. */
const minLength = 3;

const secretPatterns: readonly RegExp[] = [
	/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, // API keys such as Anthropic's
	/\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub tokens
	/\bgithub_pat_[A-Za-z0-9_]{20,}/g,
	/\bAKIA[0-9A-Z]{16}\b/g, // AWS access key ids
	/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, // JWTs
];

/** NAME_KEY=value, NAME_TOKEN=value and the like, with nothing between = and the value. */
const secretAssignment =
	/\b([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD))=(["']?)[^\s"'`]{8,}/g;
const bearer = /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g;

const emailPattern =
	/[A-Za-z0-9._%+-]+@[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const keptEmails: ReadonlySet<string> = new Set([
	"noreply@anthropic.com",
	"git@github.com",
]);
const keptEmailDomain = /@(?:[A-Za-z0-9-]+\.)*example\.(?:com|org|net)$/i;

type Rules = {
	literals: RegExp | undefined;
	hostname: string | undefined;
	hostnamePatterns: RegExp[];
};

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The folder name Claude Code gives a project's logs: every character but letters and digits becomes "-". */
export function projectLogDir(cwd: string): string {
	return cwd.replace(/[^A-Za-z0-9]/g, "-");
}

/** The owner in a git remote URL, such as "owner" in git@github.com:owner/repo.git. */
export function remoteOwner(url: string): string | undefined {
	return /[:/]([^/:]+)\/[^/]+?(?:\.git)?\/?$/.exec(url.trim())?.[1];
}

export function personalValues(facts: MachineFacts): Personal {
	const values: PersonalValue[] = [];
	const add = (label: string, value: string | undefined) => {
		const trimmed = value?.trim() ?? "";
		if (trimmed.length >= minLength) values.push({ label, value: trimmed });
	};
	add("home folder", facts.home);
	add("username", facts.username);
	add("email", facts.gitEmail);
	if (facts.gitEmail.includes("@")) add("email", facts.gitEmail.split("@")[0]);
	add("name", facts.gitName);
	for (const part of facts.gitName.split(/\s+/)) add("name", part);
	add("git remote owner", remoteOwner(facts.remoteUrl));
	return { values, hostname: facts.hostname.trim() || undefined };
}

/**
 * Ids and emails found under account keys, to replace wherever else they
 * appear too. Other values there are replaced only in place: a plain word
 * replaced everywhere would spoil the text.
 */
export function accountValues(entries: readonly unknown[]): PersonalValue[] {
	const found = new Set<string>();
	const visit = (value: unknown, inAccount: boolean) => {
		if (typeof value === "string") {
			if (!inAccount) return;
			if (/^[0-9a-f-]{16,}$/i.test(value)) found.add(value);
			if (value.includes("@")) {
				found.add(value);
				const name = value.split("@")[0] ?? "";
				if (name.length >= minLength) found.add(name);
			}
			return;
		}
		if (Array.isArray(value)) {
			for (const item of value) visit(item, inAccount);
			return;
		}
		if (isRecord(value)) {
			for (const [key, item] of Object.entries(value))
				visit(item, inAccount || accountKeys.has(key));
		}
	};
	for (const entry of entries) visit(entry, false);
	return [...found].map((value) => ({ label: "account field", value }));
}

function hostnamePatterns(hostname: string): RegExp[] {
	const name = escapeRegExp(hostname);
	return [
		// "hostname":"name", also inside JSON held in a string, where the quotes are escaped.
		new RegExp(`(\\\\*"hostname\\\\*"\\s*:\\s*\\\\*")${name}(?=\\\\*")`, "g"),
		// user@name: in a shell prompt.
		new RegExp(`@${name}(?=[:\\s]|$)`, "g"),
	];
}

function compile(values: readonly PersonalValue[], hostname?: string): Rules {
	const literals = [...new Set(values.map((v) => v.value))]
		.filter((v) => v.length >= minLength)
		// Longest first, so a home folder goes before the username inside it.
		.sort((a, b) => b.length - a.length);
	return {
		literals:
			literals.length > 0
				? new RegExp(literals.map(escapeRegExp).join("|"), "gi")
				: undefined,
		hostname,
		hostnamePatterns: hostname ? hostnamePatterns(hostname) : [],
	};
}

function redactWith(text: string, rules: Rules): string {
	let out = text;
	for (const pattern of secretPatterns) out = out.replace(pattern, redacted);
	out = out.replace(secretAssignment, `$1=$2${redacted}`);
	out = out.replace(bearer, `Bearer ${redacted}`);
	out = out.replace(emailPattern, (email) =>
		keptEmails.has(email.toLowerCase()) || keptEmailDomain.test(email)
			? email
			: redacted,
	);
	if (rules.literals) out = out.replace(rules.literals, redacted);
	const [field, prompt] = rules.hostnamePatterns;
	if (field) out = out.replace(field, `$1${redacted}`);
	if (prompt) out = out.replace(prompt, `@${redacted}`);
	return out;
}

/** Replaces secrets, email addresses (but example ones) and the personal values in one text. */
export function redactText(text: string, personal: Personal): string {
	return redactWith(text, compile(personal.values, personal.hostname));
}

function redactValue(
	value: unknown,
	rules: Rules,
	key: string | undefined,
	inAccount: boolean,
): unknown {
	if (typeof value === "string") {
		if (value === "") return value;
		if (inAccount) return redacted;
		if (key === "signature" || key === "base64") return removed;
		if (key === "hostname" && value === rules.hostname) return redacted;
		return redactWith(value, rules);
	}
	if (Array.isArray(value))
		return value.map((item) => redactValue(item, rules, key, inAccount));
	if (isRecord(value)) {
		// An image's source ({ type: "base64", data }) or encrypted thinking.
		const holdsBlob =
			value.type === "base64" || value.type === "redacted_thinking";
		const out: Record<string, unknown> = {};
		for (const [k, item] of Object.entries(value)) {
			out[redactWith(k, rules)] =
				holdsBlob && k === "data" && typeof item === "string"
					? removed
					: redactValue(item, rules, k, inAccount || accountKeys.has(k));
		}
		return out;
	}
	return value;
}

/** Which personal values or secrets are still in the text, by label. */
export function findLeaks(
	text: string,
	values: readonly PersonalValue[],
	hostname?: string,
): string[] {
	const lower = text.toLowerCase();
	const labels = new Set<string>();
	for (const { label, value } of values)
		if (value.length >= minLength && lower.includes(value.toLowerCase()))
			labels.add(label);
	// Without the g flag, test() keeps no state between calls.
	for (const pattern of secretPatterns)
		if (new RegExp(pattern.source).test(text))
			labels.add("secret key or token");
	if (hostname)
		for (const pattern of hostnamePatterns(hostname))
			if (new RegExp(pattern.source).test(text)) labels.add("hostname");
	return [...labels];
}

/**
 * Scrubs a Claude Code session log: one JSON entry per line. Account fields
 * become <redacted>, images and thinking signatures <removed>, and every
 * string has its secrets, emails and personal values replaced. Every line
 * stays valid JSON. The last line of a log still being written can be cut
 * short, so a last line without its newline is left out.
 */
export function scrubLog(text: string, personal: Personal): ScrubResult {
	const complete = text.endsWith("\n")
		? text
		: text.slice(0, text.lastIndexOf("\n") + 1);
	const entries: unknown[] = [];
	complete.split("\n").forEach((line, index) => {
		if (line.trim() === "") return;
		try {
			const entry: unknown = JSON.parse(line);
			entries.push(entry);
		} catch {
			throw new Error(`line ${index + 1} is not valid JSON`);
		}
	});
	const values = [...personal.values, ...accountValues(entries)];
	const rules = compile(values, personal.hostname);
	const out = entries
		.map((entry) => JSON.stringify(redactValue(entry, rules, undefined, false)))
		.join("\n");
	const clean = out === "" ? "" : `${out}\n`;
	return {
		text: clean,
		lines: entries.length,
		leaks: findLeaks(clean, values, personal.hostname),
	};
}
