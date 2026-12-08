import { describe, expect, it } from "vitest";
import type { AiCallItem } from "../../src/api/schemas.js";
import {
	aiCallsProblemView,
	aiCallsView,
	outcomeText,
} from "../../src/web/ai-calls-view.js";
import { closeForm } from "../../src/web/icons.js";

const call = (more: Partial<AiCallItem>): AiCallItem => ({
	feature: "standup",
	at: "2026-12-08T15:00:00.000Z",
	ms: 840,
	outcome: "ok",
	reason: null,
	...more,
});

/** The time as the test's own text, so the browser's time zone plays no part. */
const clock = (at: string) => `T${at.slice(11, 19)}`;

describe("outcomeText (D39)", () => {
	it("says ok, or fallback with the reason in words", () => {
		expect(outcomeText(call({}))).toBe("ok");
		expect(outcomeText(call({ outcome: "fallback", reason: "disabled" }))).toBe(
			"fallback: AI off",
		);
		expect(outcomeText(call({ outcome: "fallback", reason: "timeout" }))).toBe(
			"fallback: timed out",
		);
		expect(
			outcomeText(call({ outcome: "fallback", reason: "invalid-output" })),
		).toBe("fallback: answer did not match the schema");
	});

	it.each([
		["rate-limit", "rate limit"],
		["provider-down", "provider down"],
		["circuit-open", "paused after failures"],
		["over-budget", "hourly cap reached"],
		["rejected", "request refused"],
	])("puts %s in words", (reason, words) => {
		expect(outcomeText(call({ outcome: "fallback", reason }))).toBe(
			`fallback: ${words}`,
		);
	});

	it("shows a reason it does not know as it is, and a fallback with none as fallback", () => {
		expect(outcomeText(call({ outcome: "fallback", reason: "new-kind" }))).toBe(
			"fallback: new-kind",
		);
		expect(outcomeText(call({ outcome: "fallback", reason: null }))).toBe(
			"fallback",
		);
	});
});

describe("aiCallsView (D39)", () => {
	it("lists the calls in order, with time, feature, ms and result", () => {
		const view = aiCallsView(
			[
				call({ feature: "negotiator", at: "2026-12-08T15:01:02.000Z" }),
				call({ ms: 0, outcome: "fallback", reason: "disabled" }),
			],
			clock,
		).text;

		expect(view).toContain('<h3 id="ai-calls-title">AI calls</h3>');
		expect(view).toContain(
			'<th scope="col">Time</th><th scope="col">Feature</th><th scope="col">ms</th><th scope="col">Result</th>',
		);
		const rows = view.match(/<tr>\s*<td>(?:(?!<\/tr>).)*<\/tr>/gs) ?? [];
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatch(
			/<td><time datetime="2026-12-08T15:01:02.000Z">T15:01:02<\/time><\/td>\s*<td>negotiator<\/td>\s*<td>840<\/td>\s*<td>ok<\/td>/,
		);
		expect(rows[1]).toMatch(
			/<td>standup<\/td>\s*<td>0<\/td>\s*<td>fallback: AI off<\/td>/,
		);
	});

	it("says what ok means and how many calls it keeps, and closes without script from its title (D41)", () => {
		const view = aiCallsView([call({})], clock).text;

		expect(view).toContain(
			"The last 50 calls since the server started, newest first. ok means the AI answered; a feature may still refuse an answer and use its fallback.",
		);
		expect(view).toMatch(/^<header>/);
		expect(view).toContain(
			`<header><h3 id="ai-calls-title">AI calls</h3>${closeForm.text}</header>`,
		);
		expect(view).not.toContain("<footer>");
	});

	it("gives the time as the browser shows times, unless told otherwise", () => {
		const at = "2026-12-08T15:01:02.000Z";

		expect(aiCallsView([call({ at })]).text).toContain(
			`<time datetime="${at}">${new Date(at).toLocaleTimeString()}</time>`,
		);
	});

	it("says when there are no calls yet, with no table", () => {
		const view = aiCallsView([], clock).text;

		expect(view).toContain("<p>No AI calls since the server started.</p>");
		expect(view).not.toContain("<table>");
	});

	it("escapes a feature name", () => {
		expect(aiCallsView([call({ feature: "<b>x</b>" })], clock).text).toContain(
			"<td>&lt;b&gt;x&lt;/b&gt;</td>",
		);
	});
});

describe("aiCallsProblemView (D39)", () => {
	it("says why the calls could not be loaded, and can still be closed", () => {
		const view = aiCallsProblemView("the server did not answer").text;

		expect(view).toContain(
			'<p role="alert">The AI calls could not be loaded: the server did not answer.</p>',
		);
		expect(view).toContain(
			`<header><h3 id="ai-calls-title">AI calls</h3>${closeForm.text}</header>`,
		);
	});
});
