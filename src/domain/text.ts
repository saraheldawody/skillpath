/** Text from the AI, ready to show: trimmed, spaces collapsed, at most `max` characters. */
export const tidyText = (text: string, max: number): string =>
	text.trim().replace(/\s+/g, " ").slice(0, max).trim();

/** Names joined for a sentence: "Docker", "Linux and Docker", "Bash, Linux and Docker". */
export function listNames(names: readonly string[]): string {
	if (names.length <= 1) return names[0] ?? "";
	return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The text as a sentence: with a full stop unless it ends with one already, or with ! or ?. */
export const asSentence = (text: string): string =>
	/[.!?]$/.test(text) ? text : `${text}.`;
