import { describe, expect, it } from "vitest";
import type { AgentAnswer } from "../../src/api/schemas.js";
import {
	type CoachTurn,
	chatView,
	confirmSkipMessage,
	historyFor,
} from "../../src/web/coach-view.js";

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

describe("historyFor (D30)", () => {
	it("gives the last 6 turns, oldest first, with the coach's replies as text", () => {
		const turns = [
			said("1"),
			answered({ reply: "2" }),
			said("3"),
			answered({ reply: "4" }),
			said("5"),
			answered({ reply: "6" }),
			said("7"),
			answered({ reply: "8" }),
		];

		expect(historyFor(turns)).toEqual([
			{ role: "user", text: "3" },
			{ role: "assistant", text: "4" },
			{ role: "user", text: "5" },
			{ role: "assistant", text: "6" },
			{ role: "user", text: "7" },
			{ role: "assistant", text: "8" },
		]);
		expect(historyFor([])).toEqual([]);
	});
});

describe("chatView (D32)", () => {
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

		expect(view).toContain("What changed in your path (see the Path tab):");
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

		expect(view).toContain("Your path did not change.");
		expect(view).not.toContain("<li>");
	});

	it("offers a Yes, skip button for each goal skip the newest answer asks about (D28)", () => {
		const view = chatView(
			[
				answered({ confirmSkips: [{ skillId: 204, skillName: "Linux" }] }),
				said("And Docker?"),
				answered({
					confirmSkips: [
						{ skillId: 13, skillName: "Docker" },
						{ skillId: 97, skillName: "Bash <cli>" },
					],
				}),
			],
			false,
		).text;

		expect(skipButtons(view)).toEqual([
			'<button type="button" data-action="confirm-skip" data-skill-id="13">Yes, skip Docker</button>',
			'<button type="button" data-action="confirm-skip" data-skill-id="97">Yes, skip Bash &lt;cli&gt;</button>',
		]);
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
		expect(confirmSkipMessage("Docker")).toBe("Yes, skip Docker.");
	});
});
