import type { AgentAnswer, CoachTurn } from "../api/schemas.js";
import { listNames } from "../domain/text.js";
import { html, type SafeHtml } from "./html.js";

// The coach chat (D30, D32): the turns so far, what each answer changed, and
// a way to confirm the goal skips the coach asked about: a button for one
// skill, a checkbox list for several. The server saves the chat (D36), so
// the turns are the ones it sent. Pure: the page's buttons are named by
// data-action, and app.ts handles them.

/**
 * What confirming sends, with the skipped skills' ids in confirmedSkips
 * (D28). The skills the user unchecked are named too, so the coach knows
 * they stay.
 */
export function confirmSkipMessage(
	skip: readonly string[],
	keep: readonly string[] = [],
): string {
	const kept = keep.length > 0 ? ` Keep ${listNames(keep)}.` : "";
	return `Yes, skip ${listNames(skip)}.${kept}`;
}

/**
 * What the answer changed, from the list code built (D30), so a reply that
 * claims more than the tools did is easy to see.
 */
function changesView(answer: AgentAnswer): SafeHtml {
	if (answer.changes.length === 0) {
		return html`<p><small>Your path and tasks did not change.</small></p>`;
	}
	return html`<p><small>What changed in your path and tasks (see the Path tab):</small></p>
<ul>${answer.changes.map((change) => html`<li>${change.summary}</li>`)}</ul>`;
}

/**
 * A Yes, skip button for one skill; for several, a checkbox each, all
 * checked, and one button that skips the checked ones.
 */
function confirmButtons(answer: AgentAnswer): SafeHtml {
	const [only, ...others] = answer.confirmSkips;
	if (only === undefined) return html``;
	if (others.length === 0) {
		return html`<button type="button" data-action="confirm-skip" data-skill-id="${only.skillId}">Yes, skip ${only.skillName}</button>`;
	}
	return html`<form id="confirm-skips">
	<fieldset>
		<legend>Skip these goal skills? Uncheck any you want to keep.</legend>
		${answer.confirmSkips.map((skip) => html`<label><input type="checkbox" name="confirm-skip" value="${skip.skillId}" checked> ${skip.skillName}</label>`)}
	</fieldset>
	<button type="submit">Skip the checked skills</button>
</form>`;
}

function turnView(turn: CoachTurn, isLast: boolean, waiting: boolean) {
	if (turn.role === "user") {
		return html`<p><strong>You:</strong> ${turn.text}</p>`;
	}
	// Only the newest answer's buttons still fit the path.
	const buttons = isLast && !waiting;
	return html`<article>
	<p><strong>Coach:</strong> ${turn.answer.reply}</p>
	${changesView(turn.answer)}
	${buttons && confirmButtons(turn.answer)}
</article>`;
}

/**
 * The chat so far, and a line while the coach is answering. `older` says the
 * server has older turns than these (D36).
 */
export function chatView(
	turns: readonly CoachTurn[],
	waiting: boolean,
	older = false,
): SafeHtml {
	const last = turns.length - 1;
	return html`${older && html`<p><small>Older messages are not shown.</small></p>`}
${turns.map((turn, i) => turnView(turn, i === last, waiting))}
${waiting && html`<p aria-busy="true">The coach is answering…</p>`}`;
}
