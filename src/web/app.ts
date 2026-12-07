import type { AiStatus, Catalog } from "../api/schemas.js";
import type { AiMeta } from "../domain/ai-meta.js";
import type { Profile } from "../domain/profile.js";
import { createApi } from "./api.js";
import type { SafeHtml } from "./html.js";
import {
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
};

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

function say(message: string): void {
	find("#profile-message", HTMLElement).textContent = message;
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
		say("Write what you want to build first.");
		return;
	}
	const result = await api.understandGoal(text);
	if (!result.ok) {
		say(result.message);
		return;
	}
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
	state.profile = undefined;
	renderProfile(state);
}

/** Creates the profile, or saves its skills and goal (name, years and hours stay, D32). */
async function saveProfile(state: State, fields: FormData): Promise<void> {
	if (state.profile === undefined) {
		const form = newProfileFromFields(fields, state.catalog);
		if (!form.ok) return say(form.message);
		const created = await api.createProfile(form.value);
		if (!created.ok) return say(created.message);
		localStorage.setItem(profileKey, created.value.id);
		state.profile = created.value;
		renderProfile(state);
		return say("Profile created.");
	}
	const skills = skillsFromFields(fields, state.catalog);
	if (!skills.ok) return say(skills.message);
	const goal = goalFromFields(fields);
	if (!goal.ok) return say(goal.message);
	const id = state.profile.id;
	const savedSkills = await api.saveSkills(id, skills.value);
	if (!savedSkills.ok) return say(savedSkills.message);
	const savedGoal = await api.saveGoal(id, goal.value);
	if (!savedGoal.ok) return say(savedGoal.message);
	state.profile = savedGoal.value;
	renderProfile(state);
	say("Saved.");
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

function listen(state: State): void {
	const actions: Record<string, (el: HTMLElement) => unknown> = {
		"add-skill-row": () => {
			const rows = find("#skill-rows", HTMLElement);
			rows.insertAdjacentHTML("beforeend", skillRowView().text);
			rows.querySelector<HTMLInputElement>("div:last-child input")?.focus();
		},
		"remove-skill-row": (el) => el.closest("[role=group]")?.remove(),
		"find-skills": (el) =>
			whileBusy(el instanceof HTMLButtonElement ? el : null, () =>
				findSkills(state),
			),
		"use-role": (el) => useRole(el.dataset.roleId ?? ""),
		"new-profile": () => newProfile(state),
	};

	document.addEventListener("click", (event) => {
		const el =
			event.target instanceof Element
				? event.target.closest<HTMLElement>("[data-action]")
				: null;
		if (el !== null) void actions[el.dataset.action ?? ""]?.(el);
	});

	document.addEventListener("change", (event) => {
		const el = event.target;
		if (el instanceof HTMLInputElement && el.name === "goal-kind") {
			showGoalKind(el.value);
		}
	});

	document.addEventListener("submit", (event) => {
		const form = event.target;
		if (!(form instanceof HTMLFormElement) || form.id !== "profile-form") {
			return;
		}
		event.preventDefault();
		const button = form.querySelector<HTMLButtonElement>("[type=submit]");
		void whileBusy(button, () => saveProfile(state, new FormData(form)));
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
	};
	renderBadge(state);
	renderProfile(state);
	listen(state);
}

start().catch((error: unknown) => {
	find("#profile-body", HTMLElement).textContent =
		error instanceof Error ? error.message : "The page could not load.";
});
