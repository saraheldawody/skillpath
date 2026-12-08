import { describe, expect, it } from "vitest";
import type { AgentAnswer, CoachTurn } from "../../src/api/schemas.js";
import { chatView, confirmSkipMessage } from "../../src/web/coach-view.js";

const answer = (more: Partial<AgentAnswer> = {}): AgentAnswer => ({
	reply: "Docker needs Linux first.",
	changes: [],
	confirmSkips: [],
	meta: { source: "ai" },
	...more,
});

const said = (text: string): CoachTurn => ({ role: "user", text });
const answered = (more: Partial<AgentAnswer> = {}): CoachTurn => ({
	role: "assistant",
	answer: answer(more),
});

/** The tags in the HTML that have data-action="confirm-skip". */
const skipButtons = (text: string) =>
	text.match(/<button[^>]*data-action="confirm-skip"[^>]*>[^<]*<\/button>/g) ??
	[];

describe("chatView (D32)", () => {
	it("says when the server has older turns than those shown (D36)", () => {
		const turns = [said("Hi"), answered()];

		expect(chatView(turns, false, true).text).toMatch(
			/^<p><small>Older messages are not shown\.<\/small><\/p>\s*<p><strong>You:<\/strong> Hi/,
		);
		expect(chatView(turns, false).text).not.toContain("Older messages");
		expect(chatView(turns, false, false).text).not.toContain("Older messages");
	});

	it("shows each turn, the user's words and the coach's, escaped", () => {
		const view = chatView(
			[said("Why <Docker>?"), answered({ reply: "It needs <Linux>." })],
			false,
		).text;

		expect(view).toContain("<p><strong>You:</strong> Why &lt;Docker&gt;?</p>");
		expect(view).toContain(
			"<p><strong>Coach:</strong> It needs &lt;Linux&gt;.</p>",
		);
		expect(view.indexOf("You:")).toBeLessThan(view.indexOf("Coach:"));
	});

	it("lists what an answer changed, from the changes code built (D30)", () => {
		const view = chatView(
			[
				answered({
					changes: [
						{
							tool: "skipStep",
							skillId: 177,
							skillName: "DevOps",
							summary: "Skipped DevOps",
						},
						{
							tool: "moveStep",
							skillId: 233,
							skillName: "Git",
							summary: "Moved Git to step 5",
						},
					],
				}),
			],
			false,
		).text;

		expect(view).toContain(
			"What changed in your path and tasks (see the Path tab):",
		);
		expect(view).toContain(
			"<ul><li>Skipped DevOps</li><li>Moved Git to step 5</li></ul>",
		);
		expect(view).not.toContain("did not change");
	});

	it("says when an answer changed nothing, so a claim of a change stands out", () => {
		const view = chatView(
			[answered({ reply: "Done: I skipped Docker." })],
			false,
		).text;

		expect(view).toContain("Your path and tasks did not change.");
		expect(view).not.toContain("<li>");
	});

	it("offers a Yes, skip button when the newest answer asks about one goal skill (D28)", () => {
		const view = chatView(
			[
				answered({ confirmSkips: [{ skillId: 204, skillName: "Linux" }] }),
				said("And Docker?"),
				answered({ confirmSkips: [{ skillId: 13, skillName: "Docker" }] }),
			],
			false,
		).text;

		expect(skipButtons(view)).toEqual([
			'<button type="button" data-action="confirm-skip" data-skill-id="13">Yes, skip Docker</button>',
		]);
		expect(view).not.toContain("confirm-skips");
	});

	it("offers a checkbox list, all checked, and one Skip button when it asks about several", () => {
		const view = chatView(
			[
				answered({
					confirmSkips: [
						{ skillId: 13, skillName: "Docker" },
						{ skillId: 97, skillName: "Bash <cli>" },
					],
				}),
			],
			false,
		).text;
		const form = view.slice(view.indexOf('<form id="confirm-skips">'));

		expect(skipButtons(view)).toEqual([]);
		expect(form).toContain(
			"<legend>Skip these goal skills? Uncheck any you want to keep.</legend>",
		);
		expect(form.match(/<input [^>]*>[^<]*/g)).toEqual([
			'<input type="checkbox" name="confirm-skip" value="13" checked> Docker',
			'<input type="checkbox" name="confirm-skip" value="97" checked> Bash &lt;cli&gt;',
		]);
		expect(form).toMatch(
			/<\/fieldset>\s*<button type="submit">Skip the checked skills<\/button>\s*<\/form>/,
		);
	});

	it("offers the list on the newest answer only, and not while the coach answers", () => {
		const several = answered({
			confirmSkips: [
				{ skillId: 13, skillName: "Docker" },
				{ skillId: 88, skillName: "Kubernetes" },
			],
		});

		expect(
			chatView([several, said("Hmm"), answered()], false).text,
		).not.toContain("confirm-skips");
		expect(chatView([several], true).text).not.toContain("confirm-skips");
		expect(chatView([several], false).text).toContain(
			'<form id="confirm-skips">',
		);
	});

	it("shows a line while the coach answers, and no buttons then", () => {
		const turns = [
			answered({ confirmSkips: [{ skillId: 13, skillName: "Docker" }] }),
		];

		const waiting = chatView([...turns, said("Hmm")], true).text;
		const stillWaiting = chatView(turns, true).text;

		expect(waiting).toContain(
			'<p aria-busy="true">The coach is answering…</p>',
		);
		expect(skipButtons(waiting)).toEqual([]);
		expect(skipButtons(stillWaiting)).toEqual([]);
		expect(chatView(turns, false).text).not.toContain("aria-busy");
	});

	it("is empty before the first message", () => {
		expect(chatView([], false).text.trim()).toBe("");
	});
});

describe("confirmSkipMessage (D28)", () => {
	it("says yes in words, for the chat and the model", () => {
		expect(confirmSkipMessage(["Docker"])).toBe("Yes, skip Docker.");
		expect(confirmSkipMessage(["Docker", "Linux", "Bash"])).toBe(
			"Yes, skip Docker, Linux and Bash.",
		);
	});

	it("names the skills the user kept, so the coach knows they stay", () => {
		expect(confirmSkipMessage(["Docker"], ["Kubernetes", "Linux"])).toBe(
			"Yes, skip Docker. Keep Kubernetes and Linux.",
		);
	});
});
