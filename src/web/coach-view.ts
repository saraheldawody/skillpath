import type { AgentAnswer, CoachTurn } from "../api/schemas.js";
import { html, type SafeHtml } from "./html.js";

// The coach chat (D30, D32): the turns so far, what each answer changed, and
// a button for each goal skip the coach asked the user to confirm. The
// server saves the chat (D36), so the turns are the ones it sent. Pure: the
// page's buttons are named by data-action, and app.ts handles them.

/** What the "Yes, skip" button sends, with the skill's id in confirmedSkips (D28). */
export const confirmSkipMessage = (skillName: string): string =>
	`Yes, skip ${skillName}.`;

/**
 * What the answer changed, from the list code built (D30), so a reply that
 * claims more than the tools did is easy to see.
 */
function changesView(answer: AgentAnswer): SafeHtml {
	if (answer.changes.length === 0) {
		return html`<p><small>Your path did not change.</small></p>`;
	}
	return html`<p><small>What changed in your path (see the Path tab):</small></p>
<ul>${answer.changes.map((change) => html`<li>${change.summary}</li>`)}</ul>`;
}

function confirmButtons(answer: AgentAnswer): SafeHtml {
	return html`${answer.confirmSkips.map(
		(skip) =>
			html`<button type="button" data-action="confirm-skip" data-skill-id="${skip.skillId}">Yes, skip ${skip.skillName}</button> `,
	)}`;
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
