import type { AiStatus, Catalog, GoalUnderstanding } from "../api/schemas.js";
import type { Goal, Profile, ProfileSkill } from "../domain/profile.js";
import { listNames } from "../domain/text.js";
import { html, type SafeHtml } from "./html.js";

// What the badge and the profile part of the page show (D32), laid out as
// cards (D34). Pure: the form's field names here are the ones profile-form.ts
// reads, and the classes are styled in public/index.html.

export const badgeText: Readonly<Record<AiStatus, string>> = {
	on: "AI on",
	off: "AI off: using fallback",
};

const levelNames = [
	"1: basics",
	"2: with help",
	"3: works independently",
	"4: advanced",
	"5: expert",
] as const;

/** The five levels for a select, with one chosen. */
export function levelOptions(selected: number): SafeHtml {
	return html`${levelNames.map(
		(name, i) =>
			html`<option value="${i + 1}" ${i + 1 === selected && html`selected`}>${name}</option>`,
	)}`;
}

export const plural = (n: number, one: string, many: string) =>
	`${n} ${n === 1 ? one : many}`;

/** A skill row: a name (the graph's skills are offered as you type) and a level. */
export function skillRowView(name = "", level = 1): SafeHtml {
	return html`<div class="skill-row">
	<input name="skill-name" list="skill-names" value="${name}" maxlength="100" placeholder="A skill, for example Docker" aria-label="Skill">
	<select name="skill-level" aria-label="Level">${levelOptions(level)}</select>
	<button type="button" class="quiet" data-action="remove-skill-row" aria-label="Remove ${name || "this skill"}">×</button>
</div>`;
}

function skillsPart(catalog: Catalog, skills: readonly ProfileSkill[]) {
	const names = new Map(catalog.skills.map((s) => [s.id, s.name]));
	const rows = skills.map((s) =>
		"skillId" in s
			? skillRowView(names.get(s.skillId) ?? `skill ${s.skillId}`, s.level)
			: skillRowView(s.customName, s.level),
	);
	// The column titles are for the eye only: each field has its own label. CSS
	// hides them when the last row is removed.
	return html`<fieldset class="card">
	<legend>Your skills</legend>
	<datalist id="skill-names">${catalog.skills.map((s) => html`<option value="${s.name}"></option>`)}</datalist>
	<div id="skill-rows">
		<div class="skill-head" aria-hidden="true"><span>Skill</span><span>Level</span></div>
		${rows.length > 0 ? rows : skillRowView()}
	</div>
	<button type="button" class="quiet" data-action="add-skill-row">Add a skill</button>
</fieldset>`;
}

/** A skill the user can tick for a project goal, with the level the goal needs. */
function pickRow(skillId: number, name: string, level: number, why = "") {
	return html`<tr>
	<td><input type="checkbox" name="pick" value="${skillId}" checked aria-label="Use ${name}"></td>
	<td>${name}</td>
	<td><select name="pick-level-${skillId}" aria-label="Target level for ${name}">${levelOptions(level)}</select></td>
	<td>${why}</td>
</tr>`;
}

function picksTable(rows: readonly SafeHtml[]) {
	return html`<table>
	<thead><tr><th scope="col">Use</th><th scope="col">Skill</th><th scope="col">Target level</th><th scope="col">Why</th></tr></thead>
	<tbody>${rows}</tbody>
</table>`;
}

/** The skills suggested for a project (D19): the user ticks the ones to keep. */
export function suggestionsView(understanding: GoalUnderstanding): SafeHtml {
	const inGraph = understanding.skills.flatMap((s) =>
		"skillId" in s ? [s] : [],
	);
	const others = understanding.skills.flatMap((s) =>
		"customName" in s ? [s.customName] : [],
	);
	const roles = "roles" in understanding ? understanding.roles : [];
	return html`${understanding.meta.source === "fallback" && html`<p><small>${understanding.meta.note}</small></p>`}
${
	inGraph.length > 0
		? html`<p>Tick the skills your project needs, then save.</p>${picksTable(
				inGraph.map((s) => pickRow(s.skillId, s.skillName, s.level, s.why)),
			)}`
		: html`<p>No skill in the graph matches this project. Try other words.</p>`
}
${others.length > 0 && html`<p><small>Not in the skill graph, so not in your path: ${listNames(others)}.</small></p>`}
${roles.length > 0 && html`<p>Or aim for a role: ${roles.map((r) => html`<button type="button" class="quiet" data-action="use-role" data-role-id="${r.id}">${r.name}</button> `)}</p>`}`;
}

/** Whether a skill shows in the stack list for the typed filter: its name holds the text, case ignored. */
export const skillMatches = (name: string, filter: string): boolean =>
	name.toLowerCase().includes(filter.trim().toLowerCase());

/** The line under the stack filter: how many skills are picked, and which, in the list's order. */
export function stackNote(
	catalog: Catalog,
	picked: ReadonlySet<number>,
): string {
	const names = catalog.skills
		.filter((s) => picked.has(s.id))
		.map((s) => s.name);
	return names.length === 0
		? "No skill picked yet."
		: `${plural(names.length, "skill", "skills")} picked: ${listNames(names)}.`;
}

/**
 * The skills of a stack goal as checkboxes, with a filter. The filter has no
 * name, so it is never sent; a skill hidden by it stays picked.
 */
function stackPart(catalog: Catalog, picked: ReadonlySet<number>) {
	return html`<legend>Skills to learn</legend>
<input type="search" data-filter="stack" placeholder="Filter, for example cloud" aria-label="Filter the skills" aria-controls="stack-list" autocomplete="off">
<p id="stack-note" aria-live="polite"><small>${stackNote(catalog, picked)}</small></p>
<div id="stack-list" class="checklist">
	${catalog.skills.map((s) => html`<label><input type="checkbox" name="stack" value="${s.id}" ${picked.has(s.id) && html`checked`}> ${s.name}</label>`)}
</div>
<p id="stack-none" hidden>No skill matches this filter.</p>`;
}

type GoalKind = Goal["kind"];

const goalKindNames: Readonly<Record<GoalKind, string>> = {
	role: "A role",
	stack: "A stack of skills",
	project: "A project",
};

/** One kind of goal's fields. Only the chosen kind is on: a disabled fieldset is not sent. */
function goalKindPart(kind: GoalKind, chosen: GoalKind, content: SafeHtml) {
	return html`<fieldset data-goal="${kind}" ${kind !== chosen && html`disabled hidden`}>${content}</fieldset>`;
}

function goalPart(catalog: Catalog, goal: Goal | undefined) {
	const chosen = goal?.kind ?? "role";
	const roleId = goal?.kind === "role" ? goal.roleId : undefined;
	const stack = new Set(goal?.kind === "stack" ? goal.skillIds : []);
	const names = new Map(catalog.skills.map((s) => [s.id, s.name]));
	const picks =
		goal?.kind === "project"
			? goal.skills.map((s) =>
					pickRow(
						s.skillId,
						names.get(s.skillId) ?? `skill ${s.skillId}`,
						s.level,
					),
				)
			: [];
	const kinds = Object.entries(goalKindNames).map(
		([kind, name]) =>
			html`<label><input type="radio" name="goal-kind" value="${kind}" ${kind === chosen && html`checked`}> ${name}</label>`,
	);
	return html`<fieldset class="card">
	<legend>Your goal</legend>
	<div class="choices" role="radiogroup" aria-label="Kind of goal">${kinds}</div>
${goalKindPart(
	"role",
	chosen,
	html`<label>Role
	<select name="role">${catalog.roles.map((r) => html`<option value="${r.id}" ${r.id === roleId && html`selected`}>${r.name}</option>`)}</select>
</label>`,
)}
${goalKindPart("stack", chosen, stackPart(catalog, stack))}
${goalKindPart(
	"project",
	chosen,
	html`<label>What do you want to build?
	<textarea name="project" rows="3" maxlength="2000">${goal?.kind === "project" ? goal.description : ""}</textarea>
</label>
<button type="button" class="quiet" data-action="find-skills">Find skills</button>
<div id="goal-suggestions">${picks.length > 0 && picksTable(picks)}</div>`,
)}
</fieldset>`;
}

/** Name, years and hours: typed once, then shown as they are (D32). */
function aboutPart(profile: Profile | undefined) {
	if (profile === undefined) {
		return html`<fieldset class="card">
	<legend>About you</legend>
	<div class="about-row">
		<label>Name <input name="name" required maxlength="100" autocomplete="given-name"></label>
		<label>Years of experience <input name="years" type="number" required min="0" max="60" step="1"></label>
		<label>Hours a week for learning <input name="hours" type="number" required min="1" max="168" step="1"></label>
	</div>
</fieldset>`;
	}
	return html`<fieldset class="card">
	<legend>About you</legend>
	<div class="about-done">
		<p><strong>${profile.name}</strong>: ${plural(profile.yearsOfExperience, "year", "years")} of experience, ${plural(profile.weeklyHours, "hour", "hours")} a week for learning.<br>
		<small>To change these, start a new profile.</small></p>
		<button type="button" class="quiet" data-action="new-profile">New profile</button>
	</div>
</fieldset>`;
}

/** The profile form: empty for a new profile, filled in to change one. */
export function profileFormView(
	catalog: Catalog,
	profile: Profile | undefined,
): SafeHtml {
	return html`<form id="profile-form">
${aboutPart(profile)}
${skillsPart(catalog, profile?.skills ?? [])}
${goalPart(catalog, profile?.goal)}
<p id="profile-message" role="status"></p>
<button type="submit">${profile === undefined ? "Create profile" : "Save changes"}</button>
</form>`;
}
