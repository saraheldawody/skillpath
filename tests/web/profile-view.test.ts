import { describe, expect, it } from "vitest";
import type { Catalog } from "../../src/api/schemas.js";
import type { Profile } from "../../src/domain/profile.js";
import {
	badgeText,
	profileFormView,
	skillRowView,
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

describe("badgeText (D32)", () => {
	it("says whether AI is on, or that the fallback is used", () => {
		expect(badgeText).toEqual({ on: "AI on", off: "AI off: using fallback" });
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
		expect(view).toContain('<option value="88" >Kubernetes');
	});

	it("shows name, years and hours as they are, with a New profile button (D32)", () => {
		const view = profileFormView(catalog, profile).text;

		expect(view).toContain(
			"<strong>Sam &lt;3</strong>: 1 year of experience, 10 hours a week",
		);
		expect(view).toContain('data-action="new-profile"');
		expect(fieldsNamed(view, "name")).toEqual([]);
		expect(fieldsNamed(view, "years")).toEqual([]);
		expect(view).toContain("Save changes");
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
		expect(view).toContain('<option value="13" selected>Docker');
		expect(view).toContain('<option value="204" >Linux');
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
			'data-action="use-role" data-role-id="devops-engineer">DevOps Engineer',
		);
		expect(fieldsNamed(view, "pick")).toEqual([]);
	});
});
