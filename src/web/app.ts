import type {
	AiStatus,
	Catalog,
	GapItem,
	NamedPath,
	ReplanDiff,
} from "../api/schemas.js";
import { conflictSchema } from "../api/schemas.js";
import type { AiMeta } from "../domain/ai-meta.js";
import type { Profile } from "../domain/profile.js";
import { createApi } from "./api.js";
import { html, type SafeHtml } from "./html.js";
import { diffView, gapView, pathView } from "./path-view.js";
import {
	gapSkillFromFields,
	goalFromFields,
	newProfileFromFields,
	nextAiStatus,
	skillsFromFields,
} from "./profile-form.js";
import {
	badgeText,
	profileFormView,
	skillRowView,
	suggestionsView,
} from "./profile-view.js";

// The page in the browser (D32): its state, and the events that change it.
// What to show comes from the pure functions in the other files of src/web.

/** The profile this browser works on; "New profile" forgets it. */
const profileKey = "skillpath.profileId";

const api = createApi((url, init) => fetch(url, init));

type State = {
	ai: AiStatus;
	readonly catalog: Catalog;
	profile: Profile | undefined;
	gap: readonly GapItem[] | undefined;
	path: NamedPath | undefined;
	/** What the last replan changed; cleared when a step is marked. */
	diff: ReplanDiff | undefined;
};

/** A message to show, or undefined when all went well. */
type Problem = string | undefined;

function find<T extends Element>(
	selector: string,
	type: { new (): T; prototype: T },
): T {
	const found = document.querySelector(selector);
	if (!(found instanceof type)) throw new Error(`the page has no ${selector}`);
	return found;
}

function show(target: Element, view: SafeHtml): void {
	target.innerHTML = view.text;
}

function renderBadge(state: State): void {
	const badge = find("#ai-badge", HTMLElement);
	badge.dataset.ai = state.ai;
	badge.textContent = badgeText[state.ai];
}

/** An answer that used AI moves the badge (D32). */
function noteAi(state: State, meta: AiMeta | undefined): void {
	state.ai = nextAiStatus(state.ai, meta);
	renderBadge(state);
}

function renderProfile(state: State): void {
	show(
		find("#profile-body", HTMLElement),
		profileFormView(state.catalog, state.profile),
	);
}

/** Shows a section with its view, or hides it when there is nothing to show. */
function renderSection<T>(
	id: string,
	value: T | undefined,
	view: (value: T) => SafeHtml,
): void {
	const section = find(`#${id}`, HTMLElement);
	section.hidden = value === undefined;
	show(
		find(`#${id}-body`, HTMLElement),
		value === undefined ? html`` : view(value),
	);
}

function renderPlan(state: State): void {
	renderSection("gap", state.gap, (gap) => gapView(gap, state.catalog));
	renderSection("path", state.path, pathView);
	renderSection("diff", state.diff, diffView);
}

/** A message in one part of the page: profile, gap or path. */
function say(part: "profile" | "gap" | "path", message: string): void {
	const where = document.querySelector(`#${part}-message`);
	if (where !== null) where.textContent = message;
}

/** Shows the button as busy while the work runs, so it is not pressed twice. */
async function whileBusy<T>(
	button: HTMLButtonElement | null,
	work: () => Promise<T>,
): Promise<T> {
	button?.setAttribute("aria-busy", "true");
	if (button) button.disabled = true;
	try {
		return await work();
	} finally {
		button?.removeAttribute("aria-busy");
		if (button) button.disabled = false;
	}
}

/** Only the chosen kind of goal is on; a disabled fieldset is not sent. */
function showGoalKind(kind: string): void {
	for (const part of document.querySelectorAll<HTMLFieldSetElement>(
		"fieldset[data-goal]",
	)) {
		const on = part.dataset.goal === kind;
		part.disabled = !on;
		part.hidden = !on;
	}
}

async function findSkills(state: State): Promise<void> {
	const text = find("textarea[name=project]", HTMLTextAreaElement).value;
	if (text.trim() === "") {
		say("profile", "Write what you want to build first.");
		return;
	}
	const result = await api.understandGoal(text);
	if (!result.ok) return say("profile", result.message);
	noteAi(state, result.value.meta);
	show(find("#goal-suggestions", HTMLElement), suggestionsView(result.value));
}

function useRole(roleId: string): void {
	find("input[name=goal-kind][value=role]", HTMLInputElement).checked = true;
	find("select[name=role]", HTMLSelectElement).value = roleId;
	showGoalKind("role");
}

function newProfile(state: State): void {
	const sure = window.confirm(
		"Start a new profile? This page will forget the current one.",
	);
	if (!sure) return;
	localStorage.removeItem(profileKey);
	Object.assign(state, {
		profile: undefined,
		gap: undefined,
		path: undefined,
		diff: undefined,
	});
	renderProfile(state);
	renderPlan(state);
}

/**
 * The gap and the newest path; a profile without a path gets its first one.
 * A profile just created has none, so it is not asked for.
 */
async function loadPlan(
	state: State,
	id: string,
	isNew: boolean,
): Promise<Problem> {
	const gap = await api.gap(id);
	if (!gap.ok) return gap.message;
	state.gap = gap.value;
	if (!isNew) {
		const saved = await api.getPath(id);
		if (saved.ok) {
			state.path = saved.value;
			return undefined;
		}
		if (saved.status !== 404) return saved.message;
	}
	const built = await api.buildPath(id);
	if (!built.ok) return built.message;
	noteAi(state, built.value.meta);
	state.path = built.value;
	return undefined;
}

/**
 * After the goal, skills or gap change: the path is built again, keeping the
 * work done, and the diff box says what changed (D26). Then the gap again.
 */
async function replan(state: State, id: string): Promise<Problem> {
	const planned = await api.replan(id);
	if (!planned.ok) return planned.message;
	noteAi(state, planned.value.meta);
	const { diff, ...path } = planned.value;
	state.path = path;
	state.diff = diff;
	const gap = await api.gap(id);
	if (!gap.ok) return gap.message;
	state.gap = gap.value;
	return undefined;
}

/** Creates the profile, or saves its skills and goal (name, years and hours stay, D32). */
async function saveProfile(state: State, fields: FormData): Promise<void> {
	if (state.profile === undefined) {
		const form = newProfileFromFields(fields, state.catalog);
		if (!form.ok) return say("profile", form.message);
		const created = await api.createProfile(form.value);
		if (!created.ok) return say("profile", created.message);
		localStorage.setItem(profileKey, created.value.id);
		state.profile = created.value;
		const problem = await loadPlan(state, created.value.id, true);
		renderProfile(state);
		renderPlan(state);
		return say(
			"profile",
			problem ?? "Profile created, and your path is ready.",
		);
	}
	const skills = skillsFromFields(fields, state.catalog);
	if (!skills.ok) return say("profile", skills.message);
	const goal = goalFromFields(fields);
	if (!goal.ok) return say("profile", goal.message);
	const id = state.profile.id;
	const savedSkills = await api.saveSkills(id, skills.value);
	if (!savedSkills.ok) return say("profile", savedSkills.message);
	const savedGoal = await api.saveGoal(id, goal.value);
	if (!savedGoal.ok) return say("profile", savedGoal.message);
	state.profile = savedGoal.value;
	const problem = await replan(state, id);
	renderProfile(state);
	renderPlan(state);
	say(
		"profile",
		problem ?? "Saved. Your path is updated: see what changed below.",
	);
}

/** Adds a skill to the gap, or removes one, then replans (D7, D26). */
async function changeGap(
	state: State,
	change: (id: string) => ReturnType<typeof api.gap>,
	done: string,
): Promise<void> {
	if (state.profile === undefined) return;
	const id = state.profile.id;
	const gap = await change(id);
	if (!gap.ok) return say("gap", gap.message);
	state.gap = gap.value;
	const problem = await replan(state, id);
	renderPlan(state);
	say("gap", problem ?? done);
}

async function addGapSkill(state: State, fields: FormData): Promise<void> {
	const form = gapSkillFromFields(fields, state.catalog);
	if (!form.ok) return say("gap", form.message);
	const { skillId, targetLevel } = form.value;
	const name = state.catalog.skills.find((s) => s.id === skillId)?.name;
	await changeGap(
		state,
		(id) => api.addGapSkill(id, skillId, targetLevel),
		`Added ${name}.`,
	);
}

async function removeGapSkill(state: State, skillId: number): Promise<void> {
	const name = state.gap?.find((item) => item.skillId === skillId)?.skillName;
	await changeGap(
		state,
		(id) => api.removeGapSkill(id, skillId),
		`Removed ${name}.`,
	);
}

/** Marks a step done, or skips it; a goal step is skipped only once the user confirms (D28). */
async function markStep(
	state: State,
	position: number,
	action: "done" | "skip",
): Promise<void> {
	const path = state.path;
	if (path === undefined) return;
	let marked =
		action === "done"
			? await api.markDone(path.id, position)
			: await api.skipStep(path.id, position, false);
	if (!marked.ok) {
		const conflict = conflictSchema.safeParse(marked.body);
		const ask = conflict.success && conflict.data.kind === "needs-confirmation";
		const name = path.steps.find((s) => s.position === position)?.skillName;
		if (!ask || !window.confirm(`${name} is in your goal. Skip it anyway?`)) {
			return say("path", ask ? "Not skipped." : marked.message);
		}
		marked = await api.skipStep(path.id, position, true);
		if (!marked.ok) return say("path", marked.message);
	}
	state.path = marked.value;
	state.diff = undefined;
	renderPlan(state);
}

/** The profile this browser saved, if the server still has it. */
async function savedProfile(): Promise<Profile | undefined> {
	const id = localStorage.getItem(profileKey);
	if (id === null) return undefined;
	const result = await api.getProfile(id);
	if (result.ok) return result.value;
	// Gone (a new database) or not a profile id: forget it.
	if (result.status === 404 || result.status === 400) {
		localStorage.removeItem(profileKey);
	}
	return undefined;
}

const numberIn = (el: HTMLElement, key: string) => Number(el.dataset[key]);

function listen(state: State): void {
	const actions: Record<string, (el: HTMLElement) => unknown> = {
		"add-skill-row": () => {
			const rows = find("#skill-rows", HTMLElement);
			rows.insertAdjacentHTML("beforeend", skillRowView().text);
			rows.querySelector<HTMLInputElement>("div:last-child input")?.focus();
		},
		"remove-skill-row": (el) => el.closest("[role=group]")?.remove(),
		"find-skills": () => findSkills(state),
		"use-role": (el) => useRole(el.dataset.roleId ?? ""),
		"new-profile": () => newProfile(state),
		"remove-gap-skill": (el) => removeGapSkill(state, numberIn(el, "skillId")),
		"step-done": (el) => markStep(state, numberIn(el, "position"), "done"),
		"step-skip": (el) => markStep(state, numberIn(el, "position"), "skip"),
	};

	document.addEventListener("click", (event) => {
		const el =
			event.target instanceof Element
				? event.target.closest<HTMLElement>("[data-action]")
				: null;
		const action = actions[el?.dataset.action ?? ""];
		if (el === null || action === undefined) return;
		const button = el instanceof HTMLButtonElement ? el : null;
		void whileBusy(button, async () => action(el));
	});

	document.addEventListener("change", (event) => {
		const el = event.target;
		if (el instanceof HTMLInputElement && el.name === "goal-kind") {
			showGoalKind(el.value);
		}
	});

	const forms: Record<string, (fields: FormData) => Promise<void>> = {
		"profile-form": (fields) => saveProfile(state, fields),
		"gap-add": (fields) => addGapSkill(state, fields),
	};

	document.addEventListener("submit", (event) => {
		const form = event.target;
		if (!(form instanceof HTMLFormElement)) return;
		const save = forms[form.id];
		if (save === undefined) return;
		event.preventDefault();
		const button = form.querySelector<HTMLButtonElement>("[type=submit]");
		void whileBusy(button, () => save(new FormData(form)));
	});
}

async function start(): Promise<void> {
	const [status, catalog] = await Promise.all([api.status(), api.catalog()]);
	if (!catalog.ok) {
		throw new Error(`The page could not load: ${catalog.message}.`);
	}
	const state: State = {
		ai: status.ok ? status.value : "off",
		catalog: catalog.value,
		profile: await savedProfile(),
		gap: undefined,
		path: undefined,
		diff: undefined,
	};
	const problem =
		state.profile === undefined
			? undefined
			: await loadPlan(state, state.profile.id, false);
	renderBadge(state);
	renderProfile(state);
	renderPlan(state);
	if (problem !== undefined) say("profile", problem);
	listen(state);
}

start().catch((error: unknown) => {
	find("#profile-body", HTMLElement).textContent =
		error instanceof Error ? error.message : "The page could not load.";
});
