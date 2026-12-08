import type {
	AiStatus,
	Catalog,
	CoachTurn,
	GapItem,
	NamedPath,
	ReplanDiff,
	Standup,
	StepTasks,
} from "../api/schemas.js";
import { conflictSchema } from "../api/schemas.js";
import type { AiMeta } from "../domain/ai-meta.js";
import { settableStatuses } from "../domain/path.js";
import type { Profile } from "../domain/profile.js";
import { aiCallsProblemView, aiCallsView } from "./ai-calls-view.js";
import { createApi } from "./api.js";
import { chatView, confirmSkipMessage } from "./coach-view.js";
import { html, type SafeHtml } from "./html.js";
import { icon, iconNamed } from "./icons.js";
import {
	diffView,
	gapView,
	hoursNote,
	pathView,
	stalePathNote,
} from "./path-view.js";
import {
	aboutFromFields,
	chatMessageFromFields,
	gapSkillFromFields,
	goalFromFields,
	newProfileFromFields,
	nextAiStatus,
	skillsFromFields,
	skipsFromFields,
} from "./profile-form.js";
import {
	badgeText,
	profileFormView,
	skillMatches,
	skillRowView,
	stackNote,
	suggestionsView,
} from "./profile-view.js";
import {
	chosenTab,
	isTabOn,
	offTabNote,
	type Tab,
	tabForKey,
	tabFromHash,
	tabStates,
	tabs,
} from "./tabs.js";
import { tasksDialogView, withStepTasks } from "./tasks-view.js";

// The page in the browser (D32, D33): its state, and the events that change it.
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
	/**
	 * What the last replan changed, with a line when it used other hours a
	 * week (D35); cleared when the path changes otherwise.
	 */
	diff: { steps: ReplanDiff; hours: string | undefined } | undefined;
	/** The coach chat the server saved (D36), and the turns sent since. */
	chat: CoachTurn[];
	/** True when the server has older turns than those in chat. */
	olderChat: boolean;
	/** True while the coach is answering. */
	coachWaiting: boolean;
	/** The tab shown (D33). */
	tab: Tab;
	/** The step whose task popup is open, as the server last gave it (D37). */
	tasks: StepTasks | undefined;
	/**
	 * Today's task from "I have 20 minutes" (D38), with the path it was asked
	 * on. Any change to the path makes a new path, and the task hides.
	 */
	standup: { path: NamedPath; today: Standup } | undefined;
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

/** Puts its icon into each button that index.html marks with data-icon (D41). */
function fillIcons(): void {
	for (const el of document.querySelectorAll<HTMLElement>("[data-icon]")) {
		const name = iconNamed(el.dataset.icon);
		if (name !== undefined) show(el, icon(name));
	}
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

/** Fills a part's body with its view, or empties it when there is nothing to show. */
function renderPart<T>(
	id: string,
	value: T | undefined,
	view: (value: T) => SafeHtml,
): void {
	show(
		find(`#${id}-body`, HTMLElement),
		value === undefined ? html`` : view(value),
	);
}

function renderCoach(state: State): void {
	const log = find("#coach-log", HTMLElement);
	show(log, chatView(state.chat, state.coachWaiting, state.olderChat));
	find("[data-action=clear-chat]", HTMLElement).hidden =
		state.chat.length === 0 || state.coachWaiting;
	scrollChatToEnd();
}

/** The chat scrolls in its own box (D36): show its newest turn. */
function scrollChatToEnd(): void {
	const log = find("#coach-log", HTMLElement);
	log.scrollTop = log.scrollHeight;
}

/**
 * Shows the chosen tab's panel and hides the others. Tabs other than Profile
 * are off, and say why, until there is a profile (D33).
 */
function renderTabs(state: State): void {
	const hasProfile = state.profile !== undefined;
	for (const { tab, selected, on } of tabStates(state.tab, hasProfile)) {
		const button = find(`#tab-${tab}`, HTMLButtonElement);
		button.setAttribute("aria-selected", String(selected));
		// Only the chosen tab is in the Tab order; the arrow keys reach the others.
		button.tabIndex = selected ? 0 : -1;
		if (on) {
			button.removeAttribute("aria-disabled");
			button.removeAttribute("title");
		} else {
			button.setAttribute("aria-disabled", "true");
			button.title = offTabNote;
		}
		find(`#${tab}`, HTMLElement).hidden = !selected;
	}
}

/**
 * Opens a tab and keeps it in the address, without a new history entry, so a
 * reload opens it again (D33). The tab bar scrolls into view if it was above.
 */
function openTab(state: State, wanted: Tab, focus = false): void {
	state.tab = chosenTab(wanted, state.profile !== undefined);
	history.replaceState(null, "", `#${state.tab}`);
	renderTabs(state);
	// A hidden box has no height, so the chat scrolls once its tab shows.
	if (state.tab === "coach") scrollChatToEnd();
	const button = find(`#tab-${state.tab}`, HTMLButtonElement);
	button.scrollIntoView({ block: "nearest" });
	if (focus) button.focus();
}

function renderPlan(state: State): void {
	renderPart("gap", state.gap, (gap) => gapView(gap, state.catalog));
	renderPart("path", state.path, (path) =>
		pathView(
			path,
			state.standup?.path === path ? state.standup.today : undefined,
		),
	);
	// The "What changed" box, in the Path tab, only after a replan (D26).
	find("#diff", HTMLElement).hidden = state.diff === undefined;
	renderPart("diff", state.diff, (diff) => diffView(diff.steps, diff.hours));
	renderCoach(state);
	renderTabs(state);
}

/** A message in one part of the page: profile, gap, path or coach. */
function say(
	part: "profile" | "gap" | "path" | "coach",
	message: string,
): void {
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

/** Hides the stack's skills that do not match the filter; a hidden skill stays picked (D34). */
function filterStack(filter: string): void {
	let shown = 0;
	for (const label of document.querySelectorAll<HTMLLabelElement>(
		"#stack-list label",
	)) {
		const on = skillMatches(label.textContent ?? "", filter);
		label.hidden = !on;
		if (on) shown += 1;
	}
	find("#stack-none", HTMLElement).hidden = shown > 0;
}

/** The line under the stack filter, after a skill is ticked or unticked. */
function noteStack(state: State): void {
	const picked = new Set(
		Array.from(
			document.querySelectorAll<HTMLInputElement>("input[name=stack]:checked"),
			(box) => Number(box.value),
		),
	);
	show(
		find("#stack-note", HTMLElement),
		html`<small>${stackNote(state.catalog, picked)}</small>`,
	);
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
		chat: [],
		olderChat: false,
		standup: undefined,
	});
	renderProfile(state);
	renderPlan(state);
	openTab(state, "profile");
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
 * After the profile or the gap changes: the path is built again, keeping the
 * work done, and the diff box says what changed (D26). Then the gap again.
 */
async function replan(state: State, id: string): Promise<Problem> {
	const planned = await api.replan(id);
	if (!planned.ok) return planned.message;
	noteAi(state, planned.value.meta);
	const { diff, ...path } = planned.value;
	const before = state.path;
	state.path = path;
	state.diff = {
		steps: diff,
		hours: before === undefined ? undefined : hoursNote(before, path),
	};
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
		say("profile", problem ?? "Profile created, and your path is ready.");
		// The new path is what to look at next (D33).
		if (problem === undefined) openTab(state, "path");
		return;
	}
	// Every part is checked before anything is sent, and about you is saved
	// first, so a refused value saves nothing (D35).
	const about = aboutFromFields(fields);
	if (!about.ok) return say("profile", about.message);
	const skills = skillsFromFields(fields, state.catalog);
	if (!skills.ok) return say("profile", skills.message);
	const goal = goalFromFields(fields);
	if (!goal.ok) return say("profile", goal.message);
	const id = state.profile.id;
	const savedAbout = await api.saveAbout(id, about.value);
	if (!savedAbout.ok) return say("profile", savedAbout.message);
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
		problem ?? "Saved. Your path is updated: see what changed in the Path tab.",
	);
	// What changed is at the top of the Path tab (D33).
	if (problem === undefined) openTab(state, "path");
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
	// The user stays on the Gap tab; the message says where the change went (D33).
	say("gap", problem ?? `${done} Your path is updated: see the Path tab.`);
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

/**
 * After a step change the server refused because this page's path is not
 * the newest (D43): the newest path and the gap are loaded, and the path
 * says so. Says whether that was the refusal.
 */
async function reloadIfStale(state: State, body: unknown): Promise<boolean> {
	const conflict = conflictSchema.safeParse(body);
	if (!conflict.success || conflict.data.kind !== "stale-path") return false;
	if (state.profile === undefined) return false;
	const problem = await reloadPlan(state, state.profile.id);
	renderPlan(state);
	say("path", problem ?? stalePathNote);
	return true;
}

/** Skips a step; a goal step is skipped only once the user confirms (D28). */
async function skipStep(state: State, position: number): Promise<void> {
	const path = state.path;
	if (path === undefined) return;
	let marked = await api.skipStep(path.id, position, false);
	if (!marked.ok) {
		if (await reloadIfStale(state, marked.body)) return;
		const conflict = conflictSchema.safeParse(marked.body);
		const ask = conflict.success && conflict.data.kind === "needs-confirmation";
		const name = path.steps.find((s) => s.position === position)?.skillName;
		if (!ask || !window.confirm(`${name} is in your goal. Skip it anyway?`)) {
			return say("path", ask ? "Not skipped." : marked.message);
		}
		marked = await api.skipStep(path.id, position, true);
		if (!marked.ok) {
			if (await reloadIfStale(state, marked.body)) return;
			return say("path", marked.message);
		}
	}
	state.path = marked.value;
	state.diff = undefined;
	renderPlan(state);
}

/**
 * Puts the focus back on a step's dropdown once the path is drawn again: in
 * the Next step card if it was there and still is, else in the table.
 */
function focusStatus(position: number, inCard: boolean): void {
	const at = `select[name=step-status][data-position="${position}"]`;
	const again =
		(inCard ? document.querySelector(`#path-body article ${at}`) : null) ??
		document.querySelector(`#path-body tbody ${at}`);
	if (again instanceof HTMLSelectElement) again.focus();
}

/**
 * Saves the status picked in a step's dropdown (D40). The dropdown waits
 * meanwhile; on an error it goes back and the path says why, or, for an old
 * path, the newest one is shown (D43). The path is drawn again, so the
 * focus goes back to the same dropdown, or to the step's row when the Next
 * step card moved on.
 */
async function changeStatus(
	state: State,
	select: HTMLSelectElement,
): Promise<void> {
	const path = state.path;
	const position = Number(select.dataset.position);
	const step = path?.steps.find((s) => s.position === position);
	const status = settableStatuses.find((s) => s === select.value);
	if (path === undefined || step === undefined || status === undefined) return;
	const inCard = select.closest("article") !== null;
	select.disabled = true;
	const answer = await api.setStepStatus(path.id, position, status);
	if (!answer.ok) {
		if (await reloadIfStale(state, answer.body)) {
			return focusStatus(position, inCard);
		}
		select.value = step.status;
		select.disabled = false;
		select.focus();
		return say("path", answer.message);
	}
	state.path = answer.value;
	state.diff = undefined;
	renderPlan(state);
	focusStatus(position, inCard);
}

/** Fills the task popup from state: the step from the path, its tasks from the server (D37). */
function renderTasks(state: State): void {
	const list = state.tasks;
	const step = state.path?.steps.find((s) => s.position === list?.position);
	if (list === undefined || step === undefined) return;
	show(find("#tasks-body", HTMLElement), tasksDialogView(step, list));
}

/** Opens a step's task popup (D37). */
async function openTasks(state: State, position: number): Promise<void> {
	const profile = state.profile;
	if (profile === undefined) return;
	const list = await api.stepTasks(profile.id, position);
	if (!list.ok) return say("path", list.message);
	state.tasks = list.value;
	renderTasks(state);
	find("#tasks-dialog", HTMLDialogElement).showModal();
}

/**
 * Checks or unchecks a task in the popup (D37). The answer updates the list,
 * the step's bar and its status. On an error the box goes back and the popup
 * says why. The other boxes wait meanwhile, so answers come back in order.
 */
async function checkTask(state: State, box: HTMLInputElement): Promise<void> {
	const profile = state.profile;
	const path = state.path;
	if (profile === undefined || path === undefined) return;
	const done = box.checked;
	const boxes = box.closest("fieldset");
	if (boxes !== null) boxes.disabled = true;
	const answer = await api.setTask(profile.id, box.value, done);
	if (!answer.ok) {
		box.checked = !done;
		if (boxes !== null) boxes.disabled = false;
		box.focus();
		const message = document.querySelector("#tasks-message");
		if (message !== null) message.textContent = answer.message;
		return;
	}
	const before = path.steps.find((s) => s.position === answer.value.position);
	// The diff box was about an older change, once a step changes again.
	if (before?.status !== answer.value.status) state.diff = undefined;
	state.path = withStepTasks(path, answer.value);
	state.tasks = answer.value;
	renderPlan(state);
	renderTasks(state);
	// The list was drawn again: keep the focus on the same box.
	find("#tasks-body", HTMLElement)
		.querySelector<HTMLInputElement>(`input[value="${CSS.escape(box.value)}"]`)
		?.focus();
}

/**
 * "I have 20 minutes" (D38): today's task from the next step shows in its
 * card, and the focus goes to it, as the button was drawn again.
 */
async function standup(state: State): Promise<void> {
	const profile = state.profile;
	const path = state.path;
	if (profile === undefined || path === undefined) return;
	const today = await api.standup(profile.id);
	if (!today.ok) return say("path", today.message);
	noteAi(state, today.value.meta);
	state.standup = { path, today: today.value };
	renderPlan(state);
	document.querySelector<HTMLElement>("#standup")?.focus();
}

/** The AI call log popup (D39): the newest calls, read each time it opens. */
async function openAiCalls(): Promise<void> {
	const answer = await api.aiCalls();
	show(
		find("#ai-calls-body", HTMLElement),
		answer.ok
			? aiCallsView(answer.value.calls)
			: aiCallsProblemView(answer.message),
	);
	find("#ai-calls-dialog", HTMLDialogElement).showModal();
}

/** After the coach changed the path: the newest path and the gap, read again. */
async function reloadPlan(state: State, id: string): Promise<Problem> {
	const path = await api.getPath(id);
	if (!path.ok) return path.message;
	state.path = path.value;
	// The diff box was about an older change.
	state.diff = undefined;
	const gap = await api.gap(id);
	if (!gap.ok) return gap.message;
	state.gap = gap.value;
	return undefined;
}

/**
 * Sends a message to the coach (D30); the server adds the earlier turns and
 * saves the message with the answer (D36). The message shows at once; if the
 * server does not answer, it is taken back, as the server saved nothing.
 * Says whether the coach answered.
 */
async function sendChat(
	state: State,
	message: string,
	confirmedSkips: number[],
): Promise<boolean> {
	if (state.profile === undefined) return false;
	const id = state.profile.id;
	const turn: CoachTurn = { role: "user", text: message };
	state.chat.push(turn);
	state.coachWaiting = true;
	say("coach", "");
	renderCoach(state);
	const answer = await api.talk(id, { message, confirmedSkips });
	state.coachWaiting = false;
	if (!answer.ok) {
		state.chat = state.chat.filter((t) => t !== turn);
		renderCoach(state);
		say("coach", answer.message);
		return false;
	}
	state.chat.push({ role: "assistant", answer: answer.value });
	noteAi(state, answer.value.meta);
	const problem =
		answer.value.changes.length > 0 ? await reloadPlan(state, id) : undefined;
	renderPlan(state);
	if (problem !== undefined) say("coach", problem);
	return true;
}

/** The message box: it cannot be changed while the coach answers, and empties once it has. */
async function talkToCoach(state: State, fields: FormData): Promise<void> {
	const form = chatMessageFromFields(fields);
	if (!form.ok) return say("coach", form.message);
	const box = find("textarea[name=message]", HTMLTextAreaElement);
	box.readOnly = true;
	try {
		if (await sendChat(state, form.value, [])) box.value = "";
	} finally {
		box.readOnly = false;
	}
}

/** The saved chat, when the page opens on a profile (D36). */
async function loadChat(state: State, id: string): Promise<Problem> {
	const chat = await api.chat(id);
	if (!chat.ok) return `The chat could not be loaded: ${chat.message}.`;
	state.chat = chat.value.turns;
	state.olderChat = chat.value.more;
	return undefined;
}

/** Clear chat: the server deletes the saved chat, after the user says so (D36). */
async function clearCoachChat(state: State): Promise<void> {
	if (state.profile === undefined) return;
	if (!window.confirm("Clear the whole chat with the coach?")) return;
	const chat = await api.clearChat(state.profile.id);
	if (!chat.ok) return say("coach", chat.message);
	state.chat = chat.value.turns;
	state.olderChat = chat.value.more;
	renderCoach(state);
	say("coach", "The chat is cleared.");
}

/** The "Yes, skip" button: the next message carries the user's confirmation (D28). */
async function confirmSkip(state: State, skillId: number): Promise<void> {
	const name =
		state.catalog.skills.find((s) => s.id === skillId)?.name ??
		`skill ${skillId}`;
	await sendChat(state, confirmSkipMessage([name]), [skillId]);
}

/** The confirm list for several skills: the checked ones are skipped, the others kept (D28). */
async function confirmSkips(state: State, fields: FormData): Promise<void> {
	const last = state.chat.at(-1);
	const offered = last?.role === "assistant" ? last.answer.confirmSkips : [];
	const picked = skipsFromFields(fields, offered);
	if (!picked.ok) return say("coach", picked.message);
	const { skip, keep } = picked.value;
	const names = (skills: readonly { skillName: string }[]) =>
		skills.map((s) => s.skillName);
	await sendChat(
		state,
		confirmSkipMessage(names(skip), names(keep)),
		skip.map((s) => s.skillId),
	);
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
			rows
				.querySelector<HTMLInputElement>(".skill-row:last-child input")
				?.focus();
		},
		"remove-skill-row": (el) => el.closest(".skill-row")?.remove(),
		"find-skills": () => findSkills(state),
		"use-role": (el) => useRole(el.dataset.roleId ?? ""),
		"new-profile": () => newProfile(state),
		"remove-gap-skill": (el) => removeGapSkill(state, numberIn(el, "skillId")),
		"step-skip": (el) => skipStep(state, numberIn(el, "position")),
		"open-tasks": (el) => openTasks(state, numberIn(el, "position")),
		standup: () => standup(state),
		"open-ai-calls": () => openAiCalls(),
		"confirm-skip": (el) => confirmSkip(state, numberIn(el, "skillId")),
		"clear-chat": () => clearCoachChat(state),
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
		if (el instanceof HTMLInputElement && el.name === "stack") {
			noteStack(state);
		}
		if (el instanceof HTMLInputElement && el.name === "task") {
			void checkTask(state, el);
		}
		if (el instanceof HTMLSelectElement && el.name === "step-status") {
			void changeStatus(state, el);
		}
	});

	// The task popup closes with its Close button or Escape. The path was
	// drawn again meanwhile, so the focus goes back to the step's new button.
	find("#tasks-dialog", HTMLDialogElement).addEventListener("close", () => {
		const position = state.tasks?.position;
		state.tasks = undefined;
		document
			.querySelector<HTMLElement>(
				`[data-action=open-tasks][data-position="${position}"]`,
			)
			?.focus();
	});

	// The button was off while the calls loaded, so the focus goes back to it by hand.
	find("#ai-calls-dialog", HTMLDialogElement).addEventListener("close", () => {
		find("[data-action=open-ai-calls]", HTMLButtonElement).focus();
	});

	document.addEventListener("input", (event) => {
		const el = event.target;
		if (el instanceof HTMLInputElement && el.dataset.filter === "stack") {
			filterStack(el.value);
		}
	});

	const forms: Record<string, (fields: FormData) => Promise<void>> = {
		"profile-form": (fields) => saveProfile(state, fields),
		"gap-add": (fields) => addGapSkill(state, fields),
		"coach-form": (fields) => talkToCoach(state, fields),
		"confirm-skips": (fields) => confirmSkips(state, fields),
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

	// The tab bar (D33): a click opens a tab; the arrow keys, Home and End move between tabs.
	const tabList = find("[role=tablist]", HTMLElement);
	const tabOf = (target: EventTarget | null): Tab | undefined => {
		const button =
			target instanceof Element ? target.closest("[role=tab]") : null;
		return tabs.find((tab) => button?.id === `tab-${tab}`);
	};
	tabList.addEventListener("click", (event) => {
		const tab = tabOf(event.target);
		if (tab === undefined) return;
		if (!isTabOn(tab, state.profile !== undefined)) {
			return say("profile", `${offTabNote}.`);
		}
		openTab(state, tab);
	});
	tabList.addEventListener("keydown", (event) => {
		const tab = tabOf(event.target);
		const next =
			tab === undefined
				? undefined
				: tabForKey(tab, event.key, state.profile !== undefined);
		if (next === undefined) return;
		event.preventDefault();
		openTab(state, next, true);
	});
	// A hash typed in the address bar, such as #gap, opens that tab.
	window.addEventListener("hashchange", () => {
		openTab(state, tabFromHash(location.hash, state.profile !== undefined));
	});

	// Ctrl+Enter (or Cmd+Enter) sends the message to the coach. Enter in the
	// stack filter must not send the profile form.
	document.addEventListener("keydown", (event) => {
		const el = event.target;
		const send = event.key === "Enter" && (event.ctrlKey || event.metaKey);
		if (send && el instanceof HTMLTextAreaElement && el.name === "message") {
			event.preventDefault();
			el.form?.requestSubmit();
		}
		const filter =
			el instanceof HTMLInputElement && el.dataset.filter === "stack";
		if (event.key === "Enter" && filter) event.preventDefault();
	});
}

async function start(): Promise<void> {
	fillIcons();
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
		chat: [],
		olderChat: false,
		coachWaiting: false,
		tab: "profile",
		tasks: undefined,
		standup: undefined,
	};
	const problem =
		state.profile === undefined
			? undefined
			: await loadPlan(state, state.profile.id, false);
	const chatProblem =
		state.profile === undefined
			? undefined
			: await loadChat(state, state.profile.id);
	renderBadge(state);
	renderProfile(state);
	renderPlan(state);
	// The tab in the address, unless loading failed: then Profile, with the problem.
	if (problem !== undefined) say("profile", problem);
	if (chatProblem !== undefined) say("coach", chatProblem);
	openTab(
		state,
		problem === undefined
			? tabFromHash(location.hash, state.profile !== undefined)
			: "profile",
	);
	listen(state);
}

start().catch((error: unknown) => {
	find("#profile-body", HTMLElement).textContent =
		error instanceof Error ? error.message : "The page could not load.";
});
