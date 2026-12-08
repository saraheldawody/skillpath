import type {
	NamedPath,
	NamedStep,
	StepTasks,
	TaskSummary,
} from "../api/schemas.js";
import { html, type SafeHtml } from "./html.js";
import { closeForm } from "./icons.js";

// The tasks of a path step (D37): a progress bar in the path, and the list
// in the task popup. Pure: app.ts opens the popup and sends the checks.

/** "3 / 5 tasks (60%)", or "No tasks yet" for a step whose skill has none. */
export function taskCountText(summary: TaskSummary): string {
	return summary.percent === null
		? "No tasks yet"
		: `${summary.done} / ${summary.total} tasks (${summary.percent}%)`;
}

/** A bar and the count; only the words for a step with no tasks. */
export function taskProgressView(summary: TaskSummary): SafeHtml {
	if (summary.percent === null) {
		return html`<small>${taskCountText(summary)}</small>`;
	}
	return html`<progress value="${summary.done}" max="${summary.total}" aria-label="Tasks done"></progress>
<small>${taskCountText(summary)}</small>`;
}

/**
 * The step's progress: a bar, and its count as a link-like button that opens
 * the task popup (D41); only the words for a step with no tasks. The button's
 * name keeps the words it shows, so speech control can say them.
 */
export function tasksCell(step: NamedStep): SafeHtml {
	const summary = step.tasks;
	if (summary.percent === null) return taskProgressView(summary);
	const count = taskCountText(summary);
	return html`<progress value="${summary.done}" max="${summary.total}" aria-label="Tasks done"></progress>
<button type="button" class="link" data-action="open-tasks" data-position="${step.position}" aria-label="Tasks for ${step.skillName}: ${count}">${count}</button>`;
}

const statusLines: Readonly<Record<StepTasks["status"], string>> = {
	todo: "",
	"in-progress": " This step is in progress.",
	done: " This step is done.",
	skipped: " This step is skipped.",
};

/**
 * The popup's content: the skill and its levels as the title, the level the
 * user is at, then a checkbox per task. A locked task's box is off, with the
 * level it opens at. The Close button in its header closes the dialog without
 * script. The span keeps the note from Pico's style for a small right after an
 * input.
 */
export function tasksDialogView(step: NamedStep, list: StepTasks): SafeHtml {
	const items = list.tasks.map(
		(task) => html`<label>
	<input type="checkbox" name="task" value="${task.id}" ${task.status === "done" && html`checked`} ${task.status === "locked" && html`disabled`}>
	<span>${task.description}</span>${task.status === "locked" && html` <small>Available at level ${task.requiredLevel}</small>`}
</label>`,
	);
	return html`<header><h3 id="tasks-title">${step.skillName}: Level ${step.fromLevel} → ${step.toLevel}</h3>${closeForm}</header>
<p>Your current level: <strong>${list.summary.currentLevel}</strong>.${statusLines[list.status]}</p>
${taskProgressView(list.summary)}
<fieldset>
	<legend>Tasks</legend>
	${items}
</fieldset>
<p id="tasks-message" role="alert"></p>`;
}

/** The path with one step's status and task summary as the server last gave them. */
export function withStepTasks<P extends NamedPath>(
	path: P,
	answer: StepTasks,
): P {
	return {
		...path,
		steps: path.steps.map((step) =>
			step.position === answer.position
				? { ...step, status: answer.status, tasks: answer.summary }
				: step,
		),
	};
}
