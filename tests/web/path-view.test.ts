import { describe, expect, it } from "vitest";
import type {
	Catalog,
	NamedPath,
	NamedStep,
	Standup,
} from "../../src/api/schemas.js";
import { icon } from "../../src/web/icons.js";
import {
	diffView,
	gapView,
	hoursNote,
	pathView,
	standupView,
} from "../../src/web/path-view.js";

const catalog: Catalog = {
	skills: [
		{ id: 13, name: "Docker" },
		{ id: 88, name: "Kubernetes" },
		{ id: 177, name: "DevOps" },
		{ id: 233, name: "Git" },
	],
	roles: [],
};

/** The tags in the HTML that have this data-action="..." attribute. */
const buttons = (text: string, action: string) =>
	text.match(new RegExp(`<button[^>]*data-action="${action}"[^>]*>`, "g")) ??
	[];

/** A status dropdown's choices: value:label, with * when chosen and ! when off. */
const choices = (text: string) =>
	[...text.matchAll(/<option value="([^"]+)"([^>]*)>([^<]+)<\/option>/g)].map(
		([, value, attrs = "", label]) =>
			`${value}:${label}${attrs.includes("selected") ? "*" : ""}${attrs.includes("disabled") ? "!" : ""}`,
	);

/** One table row per step, in order. */
const rows = (text: string) =>
	text.match(/<tr[ >](?:(?!<\/tr>).)*<\/tr>/gs)?.slice(1) ?? [];

describe("gapView (D32)", () => {
	const items = [
		{
			skillId: 13,
			skillName: "Docker",
			currentLevel: 1,
			targetLevel: 3,
			reason: "goal",
		},
		{
			skillId: 177,
			skillName: "DevOps",
			currentLevel: 0,
			targetLevel: 2,
			reason: "prerequisite",
		},
		{
			skillId: 233,
			skillName: "Git <cli>",
			currentLevel: 0,
			targetLevel: 4,
			reason: "added-by-user",
		},
	] as const;

	it("lists each missing skill with current → target level and the reason", () => {
		const view = gapView(items, catalog).text;

		expect(view).toMatch(
			/<td>Docker<\/td>\s*<td>1 → 3<\/td>\s*<td>in your goal<\/td>/,
		);
		expect(view).toMatch(
			/<td>DevOps<\/td>\s*<td>0 → 2<\/td>\s*<td>needed before a goal skill<\/td>/,
		);
		expect(view).toMatch(
			/<td>Git &lt;cli&gt;<\/td>\s*<td>0 → 4<\/td>\s*<td>added by you<\/td>/,
		);
	});

	it("has an x icon to remove each skill, named after it (D41)", () => {
		expect(buttons(gapView(items, catalog).text, "remove-gap-skill")).toEqual([
			'<button type="button" class="icon" aria-label="Remove Docker" data-tooltip="Remove" data-action="remove-gap-skill" data-skill-id="13">',
			expect.stringContaining('data-skill-id="177"'),
			expect.stringContaining('aria-label="Remove Git &lt;cli&gt;"'),
		]);
		expect(gapView(items, catalog).text).toContain(
			`data-skill-id="13">${icon("close").text}</button>`,
		);
	});

	it("has a box to add a skill, offering only skills not in the gap, at level 3", () => {
		const view = gapView(items, catalog).text;

		expect(view).toContain('<form id="gap-add">');
		expect(view).toContain('<option value="Kubernetes"></option>');
		expect(view).not.toContain('<option value="Docker"></option>');
		expect(view).toMatch(
			/name="gap-level"[^>]*>(?:(?!<\/select>).)*<option value="3" selected>/s,
		);
	});

	it("says when nothing is missing, and still offers the box", () => {
		const view = gapView([], catalog).text;

		expect(view).toContain("Your skills already meet your goal");
		expect(view).not.toContain("<table>");
		expect(view).toContain('<form id="gap-add">');
	});
});

function step(
	position: number,
	skillName: string,
	status: NamedStep["status"],
	more: Partial<NamedStep> = {},
): NamedStep {
	return {
		skillId: position,
		skillName,
		fromLevel: 0,
		toLevel: 3,
		hours: 10,
		reason: "goal",
		position,
		status,
		tip: null,
		tasks: { done: 0, total: 0, percent: null, currentLevel: 0 },
		...more,
	};
}

const path: NamedPath = {
	id: "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
	version: 2,
	createdAt: "2026-12-07T10:00:00.000Z",
	goal: { kind: "stack", skillIds: [1, 2, 3, 4] },
	weeklyHours: 10,
	totalHours: 54,
	weeks: 6,
	steps: [
		step(1, "DevOps", "done", {
			hours: 16,
			toLevel: 2,
			tasks: { done: 2, total: 2, percent: 100, currentLevel: 2 },
		}),
		step(2, "Docker", "todo", {
			hours: 4,
			fromLevel: 1,
			tip: {
				action: "shorten",
				reason: "You know Java <and> Linux",
				plannedHours: 8,
			},
		}),
		step(3, "Kubernetes", "todo", { hours: 34 }),
		step(4, "Git", "skipped", {
			tip: { action: "skip", reason: "You use Git every day" },
		}),
	],
};

describe("pathView (D32)", () => {
	it("starts with a Next step card for the first step to do, with its status and Skip", () => {
		const view = pathView(path).text;
		const card = view.slice(
			view.indexOf("<article"),
			view.indexOf("</article>"),
		);

		expect(card).toContain(
			"Next step: <strong>Docker</strong>, level 1 → 3, 4 h",
		);
		expect(card).toContain(
			'<select name="step-status" data-position="2" aria-label="Status of the next step, Docker">',
		);
		expect(choices(card)).toEqual([
			"todo:To do*",
			"in-progress:In progress",
			"done:Done",
		]);
		expect(buttons(card, "step-done")).toEqual([]);
		expect(buttons(card, "step-skip")).toEqual([
			'<button type="button" class="icon" aria-label="Skip Docker" data-tooltip="Skip" data-action="step-skip" data-position="2" >',
		]);
		expect(card).toContain(`data-position="2" >${icon("skip").text}</button>`);
		// The dropdown and the icon buttons share one row (D41).
		expect(card).toMatch(
			/<div class="controls"><select name="step-status".*?<\/select><button [^>]*data-action="step-skip".*?<\/button><button [^>]*data-action="standup".*?<\/button><\/div>/s,
		);
	});

	it("gives the total weeks, how far along the path is, and the hours skipped", () => {
		// Git's 10 h skipped of the steps' 64 h: 15.6%.
		expect(pathView(path).text).toContain(
			"<strong>Total: 6 weeks</strong> (54 h at 10 h a week). 29% done, 38 h left: about 4 weeks. 10 h skipped (15%).</p>",
		);
	});

	it("numbers the steps, with hours and status, and marks the next one", () => {
		const steps = rows(pathView(path).text);

		expect(steps).toHaveLength(4);
		expect(steps[0]).toMatch(
			/<td>1<\/td>\s*<td>DevOps<\/td>\s*<td>0 → 2<\/td>\s*<td>16 h<\/td>\s*<td>.*?<\/td>\s*<td><div class="controls"><select name="step-status" data-position="1" aria-label="Status of DevOps">.*?<\/select><button [^>]*data-action="step-skip"[^>]*>.*?<\/button><\/div><\/td>\s*<\/tr>$/s,
		);
		expect(choices(steps[0] ?? "")).toContain("done:Done*");
		expect(steps[1]).toMatch(/^<tr aria-current="step">/);
		expect(steps[2]).toMatch(
			/<td>34 h<\/td>\s*<td><small>No tasks yet<\/small><\/td>\s*<td><div class="controls"><select name="step-status"/,
		);
		expect(choices(steps[2] ?? "")).toContain("todo:To do*");
		expect(choices(steps[3] ?? "")).toContain("skipped:Skipped*!");
		expect(steps.filter((row) => row.includes("aria-current"))).toHaveLength(1);
	});

	it("shows each step's task progress, its count a link to the tasks when it has some (D37, D41)", () => {
		const [devops, docker] = rows(pathView(path).text);
		const view = pathView(path).text;

		// Status is the last column: Skip sits beside the dropdown, with no column of its own.
		expect(view).toContain(
			'<th scope="col">Tasks</th><th scope="col">Status</th></tr>',
		);
		expect(devops).toContain('<progress value="2" max="2"');
		expect(devops).not.toContain("<small>2 / 2 tasks (100%)</small>");
		expect(buttons(devops ?? "", "open-tasks")).toEqual([
			'<button type="button" class="link" data-action="open-tasks" data-position="1" aria-label="Tasks for DevOps: 2 / 2 tasks (100%)">',
		]);
		expect(docker).toContain("No tasks yet");
		expect(buttons(docker ?? "", "open-tasks")).toEqual([]);
	});

	it("has no Done button, and turns off Skip for a skipped step (D40)", () => {
		const view = pathView(path).text;
		const [devops, , , git] = rows(view);

		expect(buttons(view, "step-done")).toEqual([]);
		expect(buttons(devops ?? "", "step-skip")[0]).not.toContain("disabled");
		expect(buttons(git ?? "", "step-skip")[0]).toContain("disabled");
	});

	it("offers To do, In progress and Done in each step's dropdown, and Skipped only on a skipped step (D40)", () => {
		const started = {
			...path,
			steps: path.steps.map((s) =>
				s.position === 3 ? { ...s, status: "in-progress" as const } : s,
			),
		};
		const [, docker, kubernetes, git] = rows(pathView(started).text);

		expect(choices(docker ?? "")).toEqual([
			"todo:To do*",
			"in-progress:In progress",
			"done:Done",
		]);
		expect(choices(kubernetes ?? "")).toEqual([
			"todo:To do",
			"in-progress:In progress*",
			"done:Done",
		]);
		expect(choices(git ?? "")).toEqual([
			"todo:To do",
			"in-progress:In progress",
			"done:Done",
			"skipped:Skipped*!",
		]);
	});

	it("shows the AI's tips: shorter hours, or a skip, with the reason (D21)", () => {
		const view = pathView(path).text;

		expect(view).toContain(
			"AI tip: You know Java &lt;and&gt; Linux (4 h instead of 8 h)",
		);
		expect(view).toContain("AI tip: You use Git every day (skipped)");
	});

	it("shows the fallback's note when the tips could not use AI", () => {
		const view = pathView({
			...path,
			meta: { source: "fallback", note: "AI tips not available right now" },
		}).text;

		expect(view).toContain("<small>AI tips not available right now</small>");
		expect(pathView({ ...path, meta: { source: "ai" } }).text).not.toContain(
			"not available",
		);
	});

	it("says when the path is finished", () => {
		const finished = {
			...path,
			steps: path.steps.map((s) => ({ ...s, status: "done" as const })),
		};

		const view = pathView(finished).text;

		expect(view).toContain("You have finished this path");
		expect(view).toContain("100% done, 0 h left: about 0 weeks.");
		expect(view).not.toContain("aria-current");
	});

	it("says when there is nothing to learn", () => {
		const view = pathView({ ...path, steps: [], totalHours: 0, weeks: 0 }).text;

		expect(view).toContain("there is nothing to learn");
		expect(view).not.toContain("<table>");
		expect(view).toContain('id="path-message"');
	});
});

describe("standup mode in the Next step card (D38)", () => {
	const card = (view: string) =>
		view.slice(view.indexOf("<article"), view.indexOf("</article>"));
	const dockerfile = {
		id: "docker-write-dockerfile",
		description:
			"Write a Dockerfile for a small Node.js app and run it locally.",
	};
	const fromAi: Standup = {
		position: 2,
		skillName: "Docker",
		minutes: 20,
		task: "Write the FROM <and> COPY lines of a Dockerfile.",
		partOf: dockerfile,
		meta: { source: "ai" },
	};

	it("offers I have 20 minutes in the Next step card, and nowhere else", () => {
		const view = pathView(path).text;

		expect(buttons(card(view), "standup")).toEqual([
			'<button type="button" class="icon" aria-label="I have 20 minutes" data-tooltip="I have 20 minutes" data-action="standup">',
		]);
		expect(card(view)).toContain(
			`data-action="standup">${icon("timer").text}</button>`,
		);
		expect(buttons(view, "standup")).toHaveLength(1);
		expect(view).not.toContain('id="standup"');
		const finished = {
			...path,
			steps: path.steps.map((s) => ({ ...s, status: "done" as const })),
		};
		expect(buttons(pathView(finished).text, "standup")).toEqual([]);
	});

	it("shows today's task in the card, with the task it is part of", () => {
		expect(card(pathView(path, fromAi).text)).toContain(
			'<p id="standup" tabindex="-1"><strong>Today, 20 minutes:</strong> Write the FROM &lt;and&gt; COPY lines of a Dockerfile.<br><small>Part of the task: Write a Dockerfile for a small Node.js app and run it locally.</small></p>',
		);
	});

	it("hides today's task once its step is no longer the next one", () => {
		expect(pathView(path, { ...fromAi, position: 3 }).text).not.toContain(
			'id="standup"',
		);
	});

	it("gives the task once, and why, when the AI was not used", () => {
		const note =
			"AI is not available right now, so today's task is your step's next task as it is.";

		expect(
			standupView({
				...fromAi,
				task: dockerfile.description,
				meta: { source: "fallback", note },
			}).text,
		).toBe(
			`<p id="standup" tabindex="-1"><strong>Today, 20 minutes:</strong> ${dockerfile.description}<br><small>${note.replaceAll("'", "&#39;")}</small></p>`,
		);
	});

	it("has no Part of line for a step with no task to do, and takes the server's minutes", () => {
		const view = standupView({
			...fromAi,
			minutes: 15,
			task: "Read the official intro to Docker for 20 minutes.",
			partOf: null,
			meta: { source: "fallback", note: "AI is not available right now." },
		}).text;

		expect(view).toContain(
			"<strong>Today, 15 minutes:</strong> Read the official intro to Docker for 20 minutes.",
		);
		expect(view).not.toContain("Part of");
	});
});

describe("diffView (D26)", () => {
	const item = (skillName: string) => ({ skillId: 1, skillName });

	it("lists what was added, removed and kept done", () => {
		const view = diffView({
			added: [item("Git"), item("Bash")],
			removed: [
				{ ...item("Kubernetes"), status: "todo" },
				{ ...item("DevOps"), status: "done" },
				{ ...item("Terraform"), status: "in-progress" },
			],
			kept: [item("Docker")],
			keptDone: [item("Linux")],
		}).text;

		expect(view).toContain("<li>Added: Git and Bash</li>");
		expect(view).toContain(
			"<li>Removed: Kubernetes, DevOps (was done) and Terraform (was in progress)</li>",
		);
		expect(view).toContain("<li>Kept done: Linux</li>");
	});

	it("says nothing for an empty list", () => {
		const view = diffView({
			added: [item("Git")],
			removed: [],
			kept: [],
			keptDone: [],
		}).text;

		expect(view).toContain("<li>Removed: nothing</li>");
		expect(view).toContain("<li>Kept done: nothing</li>");
	});

	it("says when the steps are the same as before", () => {
		const same = diffView({
			added: [],
			removed: [],
			kept: [item("Docker")],
			keptDone: [item("Linux <2>")],
		}).text;

		expect(same).toContain("Your path has the same steps as before.");
		expect(same).toContain("Kept done: Linux &lt;2&gt;.");
		expect(same).not.toContain("<li>");
	});

	it("starts with the hours line when there is one (D35)", () => {
		const hours = "10 → 5 hours a week: about 12 weeks instead of 6.";
		const changed = diffView(
			{ added: [item("Git")], removed: [], kept: [], keptDone: [] },
			hours,
		).text;
		const same = diffView(
			{ added: [], removed: [], kept: [item("Docker")], keptDone: [] },
			hours,
		).text;

		expect(changed).toMatch(
			/^<p>10 → 5 hours a week: about 12 weeks instead of 6\.<\/p><ul>/,
		);
		expect(same).toMatch(
			/^<p>10 → 5 hours a week: [^<]*<\/p><p>Your path has the same steps/,
		);
		expect(
			diffView({ added: [], removed: [], kept: [], keptDone: [] }).text,
		).toMatch(/^<p>Your path has the same steps/);
	});
});

describe("hoursNote (D35)", () => {
	it("gives the hours before and after, and the weeks the path takes now and before", () => {
		expect(
			hoursNote({ weeklyHours: 10, weeks: 6 }, { weeklyHours: 5, weeks: 12 }),
		).toBe("10 → 5 hours a week: about 12 weeks instead of 6.");
		expect(
			hoursNote({ weeklyHours: 2, weeks: 3 }, { weeklyHours: 1, weeks: 1 }),
		).toBe("2 → 1 hour a week: about 1 week instead of 3.");
	});

	it("says when the weeks stay the same", () => {
		expect(
			hoursNote({ weeklyHours: 10, weeks: 6 }, { weeklyHours: 11, weeks: 6 }),
		).toBe("10 → 11 hours a week: still about 6 weeks.");
	});

	it("gives nothing when the hours did not change", () => {
		expect(
			hoursNote({ weeklyHours: 10, weeks: 6 }, { weeklyHours: 10, weeks: 8 }),
		).toBeUndefined();
	});
});
