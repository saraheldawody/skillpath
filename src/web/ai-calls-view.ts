import type { AiCallItem } from "../api/schemas.js";
import { maxAiCalls } from "../domain/ai-meta.js";
import { html, type SafeHtml } from "./html.js";

// The AI call log popup (D39). Pure: app.ts loads the calls and opens it.

const reasonNames: Readonly<Record<string, string>> = {
	disabled: "AI off",
	timeout: "timed out",
	"rate-limit": "rate limit",
	"provider-down": "provider down",
	"invalid-output": "answer did not match the schema",
	"circuit-open": "paused after failures",
	rejected: "request refused",
};

/** "ok", or "fallback: timed out"; a reason the page does not know shows as it is. */
export function outcomeText(
	call: Pick<AiCallItem, "outcome" | "reason">,
): string {
	if (call.outcome === "ok") return "ok";
	if (call.reason === null) return "fallback";
	return `fallback: ${reasonNames[call.reason] ?? call.reason}`;
}

/** The time a call started, as the browser shows times; tests give their own. */
export type TimeText = (at: string) => string;

const localTime: TimeText = (at) => new Date(at).toLocaleTimeString();

const title = html`<header><h3 id="ai-calls-title">AI calls</h3></header>`;
const close = html`<footer><form method="dialog"><button type="submit" class="quiet">Close</button></form></footer>`;

/** The popup: the last calls in a table, newest first, or a line when there are none. */
export function aiCallsView(
	calls: readonly AiCallItem[],
	timeText: TimeText = localTime,
): SafeHtml {
	const rows = calls.map(
		(call) => html`<tr>
	<td><time datetime="${call.at}">${timeText(call.at)}</time></td>
	<td>${call.feature}</td>
	<td>${call.ms}</td>
	<td>${outcomeText(call)}</td>
</tr>`,
	);
	const list =
		calls.length === 0
			? html`<p>No AI calls since the server started.</p>`
			: html`<table>
	<thead><tr><th scope="col">Time</th><th scope="col">Feature</th><th scope="col">ms</th><th scope="col">Result</th></tr></thead>
	<tbody>${rows}</tbody>
</table>`;
	return html`${title}
<p><small>The last ${maxAiCalls} calls since the server started, newest first. ok means the AI answered; a feature may still refuse an answer and use its fallback.</small></p>
${list}
${close}`;
}

/** The popup when the calls could not be loaded. */
export function aiCallsProblemView(message: string): SafeHtml {
	return html`${title}
<p role="alert">The AI calls could not be loaded: ${message}.</p>
${close}`;
}
