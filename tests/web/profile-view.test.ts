import { describe, expect, it } from "vitest";
import type { Catalog } from "../../src/api/schemas.js";
import type { Profile } from "../../src/domain/profile.js";
import { icon } from "../../src/web/icons.js";
import {
	badgeText,
	levelOptions,
	profileFormView,
	skillMatches,
	skillRowView,
	stackNote,
	suggestionsView,
} from "../../src/web/profile-view.js";

const catalog: Catalog = {
	skills: [
		{ id: 13, name: "Docker" },
		{ id: 88, name: "Kubernetes" },
		{ id: 204, name: "Linux" },
	],
	roles: [
		{ id: "backend-developer", name: "Backend Developer" },
		{ id: "devops-engineer", name: "DevOps Engineer" },
	],
};

const profile: Profile = {
	id: "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60",
	name: "Sam <3",
	yearsOfExperience: 1,
	weeklyHours: 10,
	skills: [
		{ skillId: 204, level: 2 },
		{ customName: "Excel", level: 4 },
	],
	goal: { kind: "stack", skillIds: [13, 88] },
	gapChoices: [],
};

/** The tags in the HTML that have this name="..." attribute. */
const fieldsNamed = (text: string, name: string) =>
	text.match(new RegExp(`<[^>]*name="${name}"[^>]*>`, "g")) ?? [];

/** The HTML from the first `from` to the next `to`. */
const between = (text: string, from: string, to: string) => {
	const start = text.indexOf(from);
	return start < 0 ? "" : text.slice(start, text.indexOf(to, start));
};

describe("badgeText (D32)", () => {
	it("says whether AI is on, or that the fallback is used", () => {
		expect(badgeText).toEqual({ on: "AI on", off: "AI off: using fallback" });
	});
});

describe("levelOptions", () => {
	it("names every level, from basics to expert (D34)", () => {
		const names = [...levelOptions(1).text.matchAll(/>([^<]+)<\/option>/g)].map(
			(m) => m[1],
		);

		expect(names).toEqual([
			"1: basics",
			"2: with help",
			"3: works independently",
			"4: advanced",
			"5: expert",
		]);
	});
});

describe("skillRowView", () => {
	it("has the name and level fields profile-form reads, with the level chosen", () => {
		const row = skillRowView("Linux", 2).text;

		expect(fieldsNamed(row, "skill-name")).toEqual([
			expect.stringContaining('value="Linux"'),
		]);
		expect(row).toContain('<option value="2" selected>');
		expect(row).not.toContain('<option value="1" selected>');
	});

	it("escapes the name", () => {
		expect(skillRowView(`"><script>`).text).toContain(
			'value="&quot;&gt;&lt;script&gt;"',
		);
	});

	it("is a row app.ts can remove, with an icon remove button named after the skill (D34, D41)", () => {
		const row = skillRowView("Linux", 2).text;

		expect(row).toMatch(/^<div class="skill-row">/);
		expect(row).toContain(
			`<button type="button" class="icon" aria-label="Remove Linux" data-tooltip="Remove" data-action="remove-skill-row">${icon("close").text}</button>`,
		);
		expect(skillRowView().text).toContain('aria-label="Remove this skill"');
	});
});

describe("profileFormView", () => {
	it("asks a new user for name, years, hours, skills and goal", () => {
		const view = profileFormView(catalog, undefined).text;

		for (const name of ["name", "years", "hours", "skill-name", "goal-kind"]) {
			expect(fieldsNamed(view, name).length).toBeGreaterThan(0);
		}
		expect(view).toContain("Create profile");
		expect(view).not.toContain("new-profile");
		// A role is the first kind of goal; the others are off until chosen.
		expect(view).toContain('value="role" checked');
		expect(view).toContain('<fieldset data-goal="role" >');
		expect(view).toContain('<fieldset data-goal="stack" disabled hidden>');
	});

	it("offers every skill and role to pick from", () => {
		const view = profileFormView(catalog, undefined).text;

		expect(view).toContain('<option value="Kubernetes"></option>');
		expect(view).toContain('<option value="devops-engineer" >DevOps Engineer');
		expect(view).toContain(
			'<input type="checkbox" name="stack" value="88" > Kubernetes',
		);
	});

	it("fills in name, years and hours to change them, with a New profile button (D35)", () => {
		const view = profileFormView(catalog, profile).text;

		expect(fieldsNamed(view, "name")).toEqual([
			expect.stringContaining('value="Sam &lt;3"'),
		]);
		expect(fieldsNamed(view, "years")).toEqual([
			expect.stringContaining('value="1"'),
		]);
		expect(fieldsNamed(view, "hours")).toEqual([
			expect.stringContaining('value="10"'),
		]);
		expect(view).toContain('data-action="new-profile"');
		expect(view).toContain("Save changes");
	});

	it("leaves name, years and hours empty for a new user", () => {
		const view = profileFormView(catalog, undefined).text;

		for (const name of ["name", "years", "hours"]) {
			expect(fieldsNamed(view, name)).toEqual([
				expect.stringContaining('value=""'),
			]);
		}
	});

	it("fills in the saved skills and goal", () => {
		const view = profileFormView(catalog, profile).text;

		expect(fieldsNamed(view, "skill-name")).toEqual([
			expect.stringContaining('value="Linux"'),
			expect.stringContaining('value="Excel"'),
		]);
		expect(view).toContain('value="stack" checked');
		expect(view).toContain('<fieldset data-goal="stack" >');
		expect(view).toContain('<fieldset data-goal="role" disabled hidden>');
		expect(fieldsNamed(view, "stack")).toEqual([
			expect.stringContaining('value="13" checked'),
			expect.stringContaining('value="88" checked'),
			expect.stringContaining('value="204" >'),
		]);
	});

	it("shows a saved project goal with its skills ticked", () => {
		const project: Profile = {
			...profile,
			goal: {
				kind: "project",
				description: "A home lab",
				skills: [{ skillId: 88, level: 4 }],
			},
		};

		const view = profileFormView(catalog, project).text;

		expect(view).toContain(">A home lab</textarea>");
		expect(fieldsNamed(view, "pick")).toEqual([
			expect.stringContaining('value="88" checked'),
		]);
		expect(view).toMatch(
			/name="pick-level-88"[^>]*>(?:(?!<\/select>).)*<option value="4" selected>/s,
		);
	});

	it("starts a new user with one empty skill row", () => {
		const view = profileFormView(catalog, undefined).text;

		expect(fieldsNamed(view, "skill-name")).toEqual([
			expect.stringContaining('value=""'),
		]);
	});
});

describe("profileFormView's layout (D34)", () => {
	const views = {
		new: profileFormView(catalog, undefined).text,
		saved: profileFormView(catalog, profile).text,
	};

	it.each(Object.entries(views))(
		"groups the %s form in three cards, in order",
		(_, view) => {
			const cards = [
				...view.matchAll(
					/<fieldset class="card">\s*<legend>([^<]+)<\/legend>/g,
				),
			].map((m) => m[1]);

			expect(cards).toEqual(["About you", "Your skills", "Your goal"]);
		},
	);

	it("puts name, years and hours in one row", () => {
		const row = between(views.new, '<div class="about-row">', "</div>");

		for (const name of ["name", "years", "hours"]) {
			expect(fieldsNamed(row, name)).toHaveLength(1);
		}
	});

	it("puts New profile, and what saving does to the path, under the saved fields (D35)", () => {
		const card = between(
			views.saved,
			"<legend>About you</legend>",
			"</fieldset>",
		);

		expect(card).toMatch(
			/<div class="about-row">[\s\S]*<\/div>\s*<div class="about-actions">\s*<p><small>Saving plans your path again with these hours\.<\/small><\/p>\s*<button type="button" class="quiet" data-action="new-profile">/,
		);
		expect(views.new).not.toContain("about-actions");
	});

	it.each(Object.entries(views))(
		"makes only the main button solid in the %s form",
		(_, view) => {
			const buttons = view.match(/<button [^>]*>/g) ?? [];
			const others = buttons.filter((b) => !b.includes('type="submit"'));

			expect(buttons.filter((b) => b.includes('type="submit"'))).toEqual([
				'<button type="submit">',
			]);
			expect(others.length).toBeGreaterThan(1);
			// Each other button has an outline, or is an icon with no box (D41).
			for (const button of others) {
				expect(button).toMatch(/class="(quiet|icon)"/);
			}
			expect(others.some((b) => b.includes('class="quiet"'))).toBe(true);
		},
	);

	it("puts column titles first in the skill rows, for the eye only", () => {
		expect(views.saved).toMatch(
			/<div id="skill-rows">\s*<div class="skill-head" aria-hidden="true"><span>Skill<\/span><span>Level<\/span><\/div>\s*<div class="skill-row">/,
		);
	});

	it("shows the kinds of goal as one radio group, with each kind's fields inside the goal card", () => {
		const card = between(
			views.new,
			"<legend>Your goal</legend>",
			'id="profile-message"',
		);

		expect(card).toContain(
			'<div class="choices" role="radiogroup" aria-label="Kind of goal">',
		);
		expect(fieldsNamed(card, "goal-kind")).toHaveLength(3);
		// The three kinds' fieldsets close before the card does.
		expect(card.match(/<fieldset data-goal=/g)).toHaveLength(3);
		expect(card.match(/<\/fieldset>/g)).toHaveLength(4);
	});

	it("offers a stack's skills as checkboxes, with a filter that is never sent", () => {
		const stack = between(
			views.saved,
			'<fieldset data-goal="stack"',
			"</fieldset>",
		);

		expect(stack).toContain("<legend>Skills to learn</legend>");
		expect(stack).toMatch(
			/<input type="search" data-filter="stack" [^>]*aria-label="Filter the skills"/,
		);
		expect(stack).not.toMatch(/<input type="search"[^>]* name=/);
		expect(fieldsNamed(stack, "stack")).toHaveLength(catalog.skills.length);
		expect(stack).toContain(
			"<small>2 skills picked: Docker and Kubernetes.</small>",
		);
		expect(stack).toContain('<p id="stack-none" hidden>');
	});

	it("says no skill is picked yet for a new user", () => {
		expect(views.new).toContain("<small>No skill picked yet.</small>");
	});
});

describe("skillMatches (D34)", () => {
	it("matches part of a name, case and spaces around the filter ignored", () => {
		expect(skillMatches("Kubernetes", "kube")).toBe(true);
		expect(skillMatches(" Kubernetes", "  NETES ")).toBe(true);
		expect(skillMatches("Docker", "kube")).toBe(false);
	});

	it("shows every skill for an empty filter", () => {
		expect(skillMatches("Docker", "")).toBe(true);
		expect(skillMatches("Docker", "   ")).toBe(true);
	});
});

describe("stackNote (D34)", () => {
	it("lists the picked skills in the list's order", () => {
		expect(stackNote(catalog, new Set([204, 13]))).toBe(
			"2 skills picked: Docker and Linux.",
		);
		expect(stackNote(catalog, new Set([88]))).toBe(
			"1 skill picked: Kubernetes.",
		);
	});

	it("leaves out ids that are not in the catalog", () => {
		expect(stackNote(catalog, new Set([999]))).toBe("No skill picked yet.");
		expect(stackNote(catalog, new Set([999, 13]))).toBe(
			"1 skill picked: Docker.",
		);
	});
});

describe("suggestionsView (D19)", () => {
	it("ticks the graph's skills at the suggested level, with the reason", () => {
		const view = suggestionsView({
			skills: [
				{ skillId: 88, skillName: "Kubernetes", level: 3, why: "runs <apps>" },
				{
					customName: "Home Assistant",
					level: 2,
					why: "the app",
					label: "not in skill graph",
				},
			],
			meta: { source: "ai" },
		}).text;

		expect(fieldsNamed(view, "pick")).toEqual([
			expect.stringContaining('value="88" checked'),
		]);
		expect(view).toMatch(
			/name="pick-level-88"[^>]*>(?:(?!<\/select>).)*<option value="3" selected>/s,
		);
		expect(view).toContain("runs &lt;apps&gt;");
		expect(view).toContain(
			"Not in the skill graph, so not in your path: Home Assistant.",
		);
		expect(view).not.toContain("use-role");
	});

	it("shows the fallback's note and offers its roles", () => {
		const view = suggestionsView({
			skills: [],
			roles: [{ id: "devops-engineer", name: "DevOps Engineer" }],
			meta: { source: "fallback", note: "AI is off: matched by words" },
		}).text;

		expect(view).toContain("AI is off: matched by words");
		expect(view).toContain("No skill in the graph matches this project.");
		expect(view).toContain(
			'<button type="button" class="quiet" data-action="use-role" data-role-id="devops-engineer">DevOps Engineer',
		);
		expect(fieldsNamed(view, "pick")).toEqual([]);
	});
});
