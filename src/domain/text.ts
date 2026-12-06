/** Text from the AI, ready to show: trimmed, spaces collapsed, at most `max` characters. */
export const tidyText = (text: string, max: number): string =>
	text.trim().replace(/\s+/g, " ").slice(0, max).trim();
