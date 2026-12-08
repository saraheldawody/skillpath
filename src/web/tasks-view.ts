import type {
	NamedPath,
	NamedStep,
	StepTasks,
	TaskSummary,
} from "../api/schemas.js";
import { html, type SafeHtml } from "./html.js";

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

/** The step's progress, and a Tasks button that opens its popup when it has tasks. */
export function tasksCell(step: NamedStep): SafeHtml {
	return html`${taskProgressView(step.tasks)}${
		step.tasks.total > 0 &&
		html`<br><button type="button" class="quiet" data-action="open-tasks" data-position="${step.position}" aria-label="Tasks for ${step.skillName}">Tasks</button>`
	}`;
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
 * level it opens at. The Close button closes the dialog without script. The
 * span keeps the note from Pico's style for a small right after an input.
 */
export function tasksDialogView(step: NamedStep, list: StepTasks): SafeHtml {
	const items = list.tasks.map(
		(task) => html`<label>
	<input type="checkbox" name="task" value="${task.id}" ${task.status === "done" && html`checked`} ${task.status === "locked" && html`disabled`}>
	<span>${task.description}</span>${task.status === "locked" && html` <small>Available at level ${task.requiredLevel}</small>`}
</label>`,
	);
	return html`<header><h3 id="tasks-title">${step.skillName}: Level ${step.fromLevel} → ${step.toLevel}</h3></header>
<p>Your current level: <strong>${list.summary.currentLevel}</strong>.${statusLines[list.status]}</p>
${taskProgressView(list.summary)}
<fieldset>
	<legend>Tasks</legend>
	${items}
</fieldset>
<p id="tasks-message" role="alert"></p>
<footer><form method="dialog"><button type="submit" class="quiet">Close</button></form></footer>`;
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
