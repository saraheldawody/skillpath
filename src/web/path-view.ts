import type {
	Catalog,
	GapItem,
	NamedPath,
	NamedStep,
	ReplanDiff,
	Standup,
} from "../api/schemas.js";
import { defaultTargetLevel, type GapReason } from "../domain/gap.js";
import { type StepStatus, settableStatuses } from "../domain/path.js";
import { nextStep, summary } from "../domain/progress.js";
import { listNames } from "../domain/text.js";
import { html, type SafeHtml } from "./html.js";
import { iconButton } from "./icons.js";
import { levelOptions, plural } from "./profile-view.js";
import { tasksCell } from "./tasks-view.js";

// What the gap, the path and the diff box show (D32). Pure: the page's
// buttons are named by data-action, and app.ts handles them.

const gapReasons: Readonly<Record<GapReason, string>> = {
	goal: "in your goal",
	prerequisite: "needed before a goal skill",
	"added-by-user": "added by you",
};

/** The missing skills, each with an x to remove it, and a box to add one. */
export function gapView(items: readonly GapItem[], catalog: Catalog): SafeHtml {
	const inGap = new Set(items.map((item) => item.skillId));
	const rows = items.map(
		(item) => html`<tr>
	<td>${item.skillName}</td>
	<td>${item.currentLevel} → ${item.targetLevel}</td>
	<td>${gapReasons[item.reason]}</td>
	<td>${iconButton("close", "Remove", html`data-action="remove-gap-skill" data-skill-id="${item.skillId}"`, `Remove ${item.skillName}`)}</td>
</tr>`,
	);
	return html`${
		items.length === 0
			? html`<p>Your skills already meet your goal: nothing is missing.</p>`
			: html`<table>
	<thead><tr><th scope="col">Skill</th><th scope="col">Level now → target</th><th scope="col">Why</th><th scope="col">Remove</th></tr></thead>
	<tbody>${rows}</tbody>
</table>`
	}
<form id="gap-add">
	<datalist id="gap-skill-names">${catalog.skills
		.filter((s) => !inGap.has(s.id))
		.map((s) => html`<option value="${s.name}"></option>`)}</datalist>
	<div role="group">
		<input name="gap-skill" list="gap-skill-names" maxlength="100" placeholder="Add a skill to learn" aria-label="Skill to add">
		<select name="gap-level" aria-label="Target level">${levelOptions(defaultTargetLevel)}</select>
		<button type="submit">Add</button>
	</div>
</form>
<p id="gap-message" role="status"></p>`;
}

/** The step's hours, with the AI's tip when it changed them (D21). */
function tipView(step: NamedStep): SafeHtml {
	const tip = step.tip;
	if (tip === null) return html``;
	return tip.action === "shorten"
		? html`<br><small>AI tip: ${tip.reason} (${step.hours} h instead of ${tip.plannedHours} h)</small>`
		: html`<br><small>AI tip: ${tip.reason} (skipped)</small>`;
}

/** The Skip button, an icon (D41); it is off for a skipped step. */
function skipButton(step: NamedStep): SafeHtml {
	return iconButton(
		"skip",
		"Skip",
		html`data-action="step-skip" data-position="${step.position}" ${step.status === "skipped" && html`disabled`}`,
		`Skip ${step.skillName}`,
	);
}

/** A status in a sentence, such as "(was in progress)". */
const statusNames: Readonly<Record<StepStatus, string>> = {
	todo: "to do",
	"in-progress": "in progress",
	done: "done",
	skipped: "skipped",
};

/** A status as a dropdown choice. */
const statusChoices: Readonly<Record<StepStatus, string>> = {
	todo: "To do",
	"in-progress": "In progress",
	done: "Done",
	skipped: "Skipped",
};

/**
 * The step's status as a dropdown (D40): To do, In progress and Done. A
 * skipped step also shows Skipped, which cannot be picked again, as Skip
 * asks first for a goal step (D28). app.ts saves a change.
 */
function statusSelect(
	step: NamedStep,
	label = `Status of ${step.skillName}`,
): SafeHtml {
	const choices: readonly StepStatus[] =
		step.status === "skipped"
			? [...settableStatuses, "skipped"]
			: settableStatuses;
	return html`<select name="step-status" data-position="${step.position}" aria-label="${label}">${choices.map(
		(status) =>
			html`<option value="${status}" ${status === step.status && html`selected`} ${status === "skipped" && html`disabled`}>${statusChoices[status]}</option>`,
	)}</select>`;
}

/**
 * Today's task in standup mode (D38), with the step's task it is part of
 * when the AI split one, and why the AI was not used when it was not. The
 * page moves the focus to it once it shows.
 */
export function standupView(today: Standup): SafeHtml {
	const partOf =
		today.partOf !== null &&
		today.partOf.description !== today.task &&
		html`<br><small>Part of the task: ${today.partOf.description}</small>`;
	const note =
		today.meta.source === "fallback" &&
		html`<br><small>${today.meta.note}</small>`;
	return html`<p id="standup" tabindex="-1"><strong>Today, ${today.minutes} minutes:</strong> ${today.task}${partOf}${note}</p>`;
}

/**
 * The next step, with its status dropdown (D40), Skip and "I have 20
 * minutes", and today's task for that step (D38).
 */
function nextCard(
	next: NamedStep | undefined,
	today: Standup | undefined,
): SafeHtml {
	if (next === undefined) {
		return html`<article><p><strong>You have finished this path:</strong> every step is done or skipped.</p></article>`;
	}
	return html`<article aria-label="Next step">
	<p>Next step: <strong>${next.skillName}</strong>, level ${next.fromLevel} → ${next.toLevel}, ${next.hours} h${tipView(next)}</p>
	<div class="controls">${statusSelect(next, `Status of the next step, ${next.skillName}`)}${skipButton(next)}${iconButton("timer", "I have 20 minutes", html`data-action="standup"`)}</div>
	${today?.position === next.position && standupView(today)}
</article>`;
}

/**
 * The path: a Next step card, the totals with the hours done, left and
 * skipped, and the numbered steps with their tasks, Done and Skip. Today's task shows in the card only while its step
 * is still the next one (D38).
 */
export function pathView(path: NamedPath, today?: Standup): SafeHtml {
	if (path.steps.length === 0) {
		return html`<p>Your skills already meet your goal: there is nothing to learn.</p>
<p id="path-message" role="status"></p>`;
	}
	const next = nextStep(path);
	const progress = summary(path);
	const rows = path.steps.map(
		(step) => html`<tr ${step === next && html`aria-current="step"`}>
	<td>${step.position}</td>
	<td>${step.skillName}${tipView(step)}</td>
	<td>${step.fromLevel} → ${step.toLevel}</td>
	<td>${step.hours} h</td>
	<td>${tasksCell(step)}</td>
	<td><div class="controls">${statusSelect(step)}${skipButton(step)}</div></td>
</tr>`,
	);
	return html`${nextCard(next, today)}
<p><strong>Total: ${plural(path.weeks, "week", "weeks")}</strong> (${path.totalHours} h at ${path.weeklyHours} h a week). ${progress.percentDone}% done, ${progress.hoursLeft} h left: about ${plural(progress.weeksLeft, "week", "weeks")}. ${progress.hoursSkipped} h skipped (${progress.percentSkipped}%).</p>
${path.meta?.source === "fallback" && html`<p><small>${path.meta.note}</small></p>`}
<table>
	<thead><tr><th scope="col">Step</th><th scope="col">Skill</th><th scope="col">Level</th><th scope="col">Hours</th><th scope="col">Tasks</th><th scope="col">Status</th></tr></thead>
	<tbody>${rows}</tbody>
</table>
<p id="path-message" role="status"></p>`;
}

const names = (items: readonly { skillName: string }[]) =>
	listNames(items.map((item) => item.skillName));

/** A path's hours a week and how many weeks it takes. */
export type PathHours = Pick<NamedPath, "weeklyHours" | "weeks">;

/** Said when a step change went to an old path, and the newest one is shown instead (D43). */
export const stalePathNote =
	"Your path changed somewhere else, so the newest one is shown now. Try your change again.";

/**
 * A line for What changed when a replan used other hours a week (D35), with
 * the weeks before and after; undefined when the hours stayed the same.
 */
export function hoursNote(
	before: PathHours,
	after: PathHours,
): string | undefined {
	if (before.weeklyHours === after.weeklyHours) return undefined;
	const hours = `${before.weeklyHours} → ${plural(after.weeklyHours, "hour", "hours")} a week`;
	const weeks = plural(after.weeks, "week", "weeks");
	return before.weeks === after.weeks
		? `${hours}: still about ${weeks}.`
		: `${hours}: about ${weeks} instead of ${before.weeks}.`;
}

/**
 * What the last replan changed (D26): added, removed and kept done, after
 * the hours line when the hours a week changed (D35).
 */
export function diffView(diff: ReplanDiff, hours?: string): SafeHtml {
	const removed = diff.removed.map((item) =>
		item.status === "todo"
			? item.skillName
			: `${item.skillName} (was ${statusNames[item.status]})`,
	);
	const hoursLine = hours !== undefined && html`<p>${hours}</p>`;
	if (diff.added.length === 0 && diff.removed.length === 0) {
		return html`${hoursLine}<p>Your path has the same steps as before.</p>
${diff.keptDone.length > 0 && html`<p>Kept done: ${names(diff.keptDone)}.</p>`}`;
	}
	return html`${hoursLine}<ul>
	<li>Added: ${diff.added.length > 0 ? names(diff.added) : "nothing"}</li>
	<li>Removed: ${removed.length > 0 ? listNames(removed) : "nothing"}</li>
	<li>Kept done: ${diff.keptDone.length > 0 ? names(diff.keptDone) : "nothing"}</li>
</ul>`;
}
