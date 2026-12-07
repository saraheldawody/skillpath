// HTML for the page (D32), built only with html`...`, which escapes every
// value it is given. Names, project text and the coach's replies are the
// user's or the AI's words, so none of them can add tags to the page.

/** HTML made by html`...`: safe to put in the page as it is. */
export class SafeHtml {
	readonly text: string;
	constructor(text: string) {
		this.text = text;
	}
}

/** A value html`...` can take: text and numbers are escaped, SafeHtml is kept, lists are joined. */
export type HtmlValue =
	| string
	| number
	| SafeHtml
	| null
	| undefined
	| false
	| readonly HtmlValue[];

const escapes: Readonly<Record<string, string>> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#39;",
};

export const escapeHtml = (text: string): string =>
	text.replace(/[&<>"']/g, (c) => escapes[c] ?? c);

function render(value: HtmlValue): string {
	if (value === null || value === undefined || value === false) return "";
	if (value instanceof SafeHtml) return value.text;
	if (Array.isArray(value)) return value.map(render).join("");
	return escapeHtml(String(value));
}

/** A template whose values are escaped; null, undefined and false give nothing. */
export function html(
	strings: TemplateStringsArray,
	...values: readonly HtmlValue[]
): SafeHtml {
	return new SafeHtml(
		strings.reduce((out, part, i) => out + part + render(values[i]), ""),
	);
}
