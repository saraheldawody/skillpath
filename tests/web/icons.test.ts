import { describe, expect, it } from "vitest";
import { html } from "../../src/web/html.js";
import {
	closeForm,
	icon,
	iconButton,
	iconNamed,
	iconNames,
} from "../../src/web/icons.js";

describe("icon (D41)", () => {
	it.each(iconNames)(
		"draws %s in the text colour, hidden from screen readers",
		(name) => {
			const svg = icon(name).text;

			expect(svg).toMatch(
				/^<svg class="icon" xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">/,
			);
			expect(svg).toMatch(/<\/svg>$/);
			// Only shapes inside: no text for a screen reader, nothing that runs.
			const inside = svg.slice(svg.indexOf(">") + 1, svg.lastIndexOf("<"));
			expect(inside).toMatch(/^(<(path|line|circle) [^<>]*\/>)+$/);
		},
	);

	it("has a different shape for each name", () => {
		const shapes = new Set(iconNames.map((name) => icon(name).text));

		expect(shapes.size).toBe(iconNames.length);
		expect(iconNames).toEqual(["skip", "close", "timer", "list", "trash"]);
	});
});

describe("iconNamed (D41)", () => {
	it("gives the icon a data-icon attribute names", () => {
		for (const name of iconNames) expect(iconNamed(name)).toBe(name);
	});

	it("gives nothing for a name we have no icon for", () => {
		expect(iconNamed(undefined)).toBeUndefined();
		expect(iconNamed("")).toBeUndefined();
		expect(iconNamed("Trash")).toBeUndefined();
		expect(iconNamed("toString")).toBeUndefined();
	});
});

describe("iconButton (D41)", () => {
	it("is a plain button with the icon, its tip as tooltip and as its name", () => {
		expect(
			iconButton("timer", "I have 20 minutes", html`data-action="standup"`)
				.text,
		).toBe(
			`<button type="button" class="icon" aria-label="I have 20 minutes" data-tooltip="I have 20 minutes" data-action="standup">${icon("timer").text}</button>`,
		);
	});

	it("can give screen readers more words than the tooltip, escaped", () => {
		const button = iconButton(
			"close",
			"Remove",
			html`data-skill-id="${7}"`,
			"Remove Git <cli>",
		).text;

		expect(button).toMatch(
			/^<button type="button" class="icon" aria-label="Remove Git &lt;cli&gt;" data-tooltip="Remove" data-skill-id="7"><svg /,
		);
	});
});

describe("closeForm (D41)", () => {
	it("closes its dialog without script, with its tooltip inside the popup", () => {
		expect(closeForm.text).toBe(
			`<form method="dialog"><button type="submit" class="icon" aria-label="Close" data-tooltip="Close" data-placement="left">${icon("close").text}</button></form>`,
		);
	});
});
