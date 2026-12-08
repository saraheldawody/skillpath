import { describe, expect, it } from "vitest";
import type { NamedPath, NamedStep, StepTasks } from "../../src/api/schemas.js";
import { closeForm } from "../../src/web/icons.js";
import {
	taskCountText,
	taskProgressView,
	tasksCell,
	tasksDialogView,
	withStepTasks,
} from "../../src/web/tasks-view.js";
import { deepFreeze } from "../domain/saved-path.js";

const docker: NamedStep = {
	skillId: 13,
	skillName: "Docker",
	fromLevel: 0,
	toLevel: 3,
	hours: 24,
	reason: "goal",
	position: 2,
	status: "todo",
	tip: null,
	tasks: { done: 1, total: 4, percent: 25, currentLevel: 1 },
};

const list: StepTasks = {
	position: 2,
	status: "todo",
	summary: { done: 1, total: 4, percent: 25, currentLevel: 1 },
	tasks: [
		{
			id: "docker-run-official-image",
			description: "Run a database <container>.",
			requiredLevel: 1,
			unlocksLevel: 2,
			status: "done",
		},
		{
			id: "docker-write-dockerfile",
			description: "Write a Dockerfile.",
			requiredLevel: 1,
			unlocksLevel: 2,
			status: "available",
		},
		{
			id: "docker-compose-app-and-db",
			description: "Write a Compose file.",
			requiredLevel: 2,
			unlocksLevel: 3,
			status: "locked",
		},
	],
};

const noTasks = { done: 0, total: 0, percent: null, currentLevel: 0 };

/** The checkbox tag of a task, by its id. */
const box = (text: string, id: string) =>
	text.match(new RegExp(`<input [^>]*value="${id}"[^>]*>`))?.[0] ?? "";

describe("taskCountText and taskProgressView (D37)", () => {
	it("count the done tasks with the percent", () => {
		expect(
			taskCountText({ done: 3, total: 5, percent: 60, currentLevel: 2 }),
		).toBe("3 / 5 tasks (60%)");
	});

	it("say No tasks yet for a step without tasks, with no bar", () => {
		expect(taskCountText(noTasks)).toBe("No tasks yet");
		expect(taskProgressView(noTasks).text).toBe("<small>No tasks yet</small>");
	});

	it("show a bar of done out of total, then the count", () => {
		expect(taskProgressView(docker.tasks).text).toMatch(
			/^<progress value="1" max="4" aria-label="Tasks done"><\/progress>\s*<small>1 \/ 4 tasks \(25%\)<\/small>$/,
		);
	});
});

describe("tasksCell (D37)", () => {
	it("has the bar, then the count as a link that opens the step's tasks (D41)", () => {
		const cell = tasksCell(docker).text;

		expect(cell).toMatch(
			/^<progress value="1" max="4" aria-label="Tasks done"><\/progress>\s*<button /,
		);
		expect(cell).toContain(
			'<button type="button" class="link" data-action="open-tasks" data-position="2" aria-label="Tasks for Docker: 1 / 4 tasks (25%)">1 / 4 tasks (25%)</button>',
		);
		// The count is the button: it is not shown a second time.
		expect(cell.split("1 / 4 tasks (25%)")).toHaveLength(3);
	});

	it("has no Tasks button for a step without tasks", () => {
		const cell = tasksCell({ ...docker, tasks: noTasks }).text;

		expect(cell).toBe("<small>No tasks yet</small>");
	});
});

describe("tasksDialogView (D37)", () => {
	const view = tasksDialogView(docker, list).text;

	it("has the skill and its levels as the title, then the current level", () => {
		expect(view).toContain('<h3 id="tasks-title">Docker: Level 0 → 3</h3>');
		expect(view).toContain("Your current level: <strong>1</strong>.</p>");
		expect(view).toContain("1 / 4 tasks (25%)");
	});

	it("has a checkbox per task, named task with the task's id, checked when done", () => {
		expect(view.match(/<input type="checkbox" name="task"/g)).toHaveLength(3);
		expect(box(view, "docker-run-official-image")).toMatch(/ checked /);
		expect(box(view, "docker-write-dockerfile")).not.toMatch(
			/checked|disabled/,
		);
	});

	it("turns off a locked task's box and says the level it opens at", () => {
		expect(box(view, "docker-compose-app-and-db")).toMatch(/ disabled>$/);
		expect(view).toContain(
			"<span>Write a Compose file.</span> <small>Available at level 2</small>",
		);
		expect(view.match(/Available at level/g)).toHaveLength(1);
	});

	it("escapes the task's words", () => {
		expect(view).toContain("Run a database &lt;container&gt;.");
	});

	it("has a place for an error, and a Close button in its title that closes the dialog (D41)", () => {
		expect(view).toContain('<p id="tasks-message" role="alert"></p>');
		expect(view).toMatch(
			/^<header><h3 id="tasks-title">Docker: Level 0 → 3<\/h3><form method="dialog">/,
		);
		expect(view).toContain(`${closeForm.text}</header>`);
		expect(view).not.toContain("<footer>");
	});

	it("says when the step is done or skipped", () => {
		expect(view).not.toContain("This step is");
		expect(tasksDialogView(docker, { ...list, status: "done" }).text).toContain(
			"<strong>1</strong>. This step is done.",
		);
		expect(
			tasksDialogView(docker, { ...list, status: "skipped" }).text,
		).toContain("This step is skipped.");
	});
});

describe("withStepTasks (D37)", () => {
	const path: NamedPath = deepFreeze({
		id: "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
		version: 1,
		createdAt: "2026-12-08T10:00:00.000Z",
		goal: { kind: "stack", skillIds: [13] },
		weeklyHours: 10,
		totalHours: 40,
		weeks: 4,
		steps: [
			{ ...docker, position: 1, skillId: 177, skillName: "DevOps" },
			docker,
		],
	});

	it("sets the status and summary of the answer's step, and keeps the rest", () => {
		const summary = { done: 4, total: 4, percent: 100, currentLevel: 3 };

		const changed = withStepTasks(path, { ...list, status: "done", summary });

		expect(changed.steps[1]).toEqual({
			...docker,
			status: "done",
			tasks: summary,
		});
		expect(changed.steps[0]).toBe(path.steps[0]);
		expect(path.steps[1]).toEqual(docker);
	});
});
