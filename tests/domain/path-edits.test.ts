import { describe, expect, it } from "vitest";
import type { SavedPath } from "../../src/domain/path.js";
import {
	completeStep,
	moveStep,
	setStepStatus,
	skipStep,
} from "../../src/domain/path-edits.js";
import { markSkipped } from "../../src/domain/progress.js";
import {
	deepFreeze,
	graph,
	namesOf,
	orderData,
	savedPathFor,
} from "./saved-path.js";

// Git, DevOps, Linux, Docker, Kubernetes. Docker needs Linux (a prereq pair),
// Kubernetes needs DevOps (its parent) and Docker; Git needs nothing.
const path = deepFreeze(
	savedPathFor({ kind: "stack", skillIds: [88, 13, 204, 233] }),
);

/** The moved path, failing the test if the move was refused. */
function moved(from: number, to: number, start: SavedPath = path) {
	const result = moveStep(start, from, to, orderData);
	if (!result.ok) throw new Error(result.reason);
	return result.path;
}

const withStatus = (status: "done" | "skipped", position: number) => ({
	...path,
	steps: path.steps.map((s) =>
		s.position === position ? { ...s, status } : s,
	),
});

describe("moveStep (D28)", () => {
	it("moves a step and numbers the steps 1 to n again, keeping everything else", () => {
		const result = moved(1, 5);

		expect(namesOf(result)).toEqual([
			"DevOps",
			"Linux",
			"Docker",
			"Kubernetes",
			"Git",
		]);
		expect(result.steps.map((s) => s.position)).toEqual([1, 2, 3, 4, 5]);
		expect(result.steps[4]).toEqual({ ...path.steps[0], position: 5 });
		expect(result).toMatchObject({ id: path.id, version: 1 });
	});

	it("moves a step past steps it has no link with, either way", () => {
		expect(namesOf(moved(2, 4))).toEqual([
			"Git",
			"Linux",
			"Docker",
			"DevOps",
			"Kubernetes",
		]);
		expect(namesOf(moved(3, 1))).toEqual([
			"Linux",
			"Git",
			"DevOps",
			"Docker",
			"Kubernetes",
		]);
	});

	it("leaves the order as it is for a move to the same place", () => {
		expect(moved(3, 3)).toEqual(path);
	});

	it("refuses to move a step before the steps it needs, naming only the ones it needs directly", () => {
		// Kubernetes needs Linux only through Docker.
		expect(moveStep(path, 5, 2, orderData)).toEqual({
			ok: false,
			kind: "breaks-order",
			reason: "Kubernetes needs DevOps and Docker first",
		});
		expect(moveStep(path, 4, 3, orderData)).toMatchObject({
			reason: "Docker needs Linux first",
		});
	});

	it("refuses to move a step after the steps that need it", () => {
		expect(moveStep(path, 3, 5, orderData)).toEqual({
			ok: false,
			kind: "breaks-order",
			reason: "Docker needs Linux first",
		});
		expect(moveStep(path, 2, 5, orderData)).toMatchObject({
			reason: "Kubernetes needs DevOps first",
		});
	});

	it("names every step that needs the moved one", () => {
		const linux = savedPathFor({ kind: "stack", skillIds: [204, 13, 97] });

		expect(namesOf(linux)).toEqual(["DevOps", "Linux", "Bash", "Docker"]);
		expect(moveStep(linux, 2, 4, orderData)).toMatchObject({
			reason: "Bash and Docker need Linux first",
		});
	});

	it("counts links through skills that are not in the path", () => {
		// Docker is known, so Kubernetes needs Linux directly (Linux -> Docker -> Kubernetes).
		const knowsDocker = savedPathFor({ kind: "stack", skillIds: [88, 204] }, [
			{ skillId: 13, level: 4 },
		]);
		const kubernetes = knowsDocker.steps.length;

		expect(namesOf(knowsDocker).at(-1)).toBe("Kubernetes");
		expect(moveStep(knowsDocker, kubernetes, 1, orderData)).toMatchObject({
			kind: "breaks-order",
			reason: "Kubernetes needs DevOps and Linux first",
		});
	});

	it("keeps prerequisites first even when they are done or skipped", () => {
		for (const status of ["done", "skipped"] as const) {
			expect(moveStep(withStatus(status, 4), 5, 4, orderData)).toMatchObject({
				reason: "Kubernetes needs Docker first",
			});
		}
	});

	it("refuses a step that does not exist and a place outside the path", () => {
		expect(moveStep(path, 6, 1, orderData)).toEqual({
			ok: false,
			kind: "no-step",
			reason: `path ${path.id} has no step 6`,
		});
		for (const to of [0, 6, 1.5]) {
			expect(moveStep(path, 1, to, orderData)).toEqual({
				ok: false,
				kind: "bad-position",
				reason: `path ${path.id} has steps 1 to 5, so a step cannot move to ${to}`,
			});
		}
	});
});

describe("skipStep (D28)", () => {
	const options = (confirmed: boolean) => ({ confirmed, graph });

	it("refuses a goal step until the user confirms", () => {
		expect(skipStep(path, 3, options(false))).toEqual({
			ok: false,
			kind: "needs-confirmation",
			reason: "Linux is a goal skill: skip it only after the user confirms",
		});
		const confirmed = skipStep(path, 3, options(true));
		expect(confirmed.ok && confirmed.path.steps[2]?.status).toBe("skipped");
	});

	it("treats a skill the user added like a goal skill", () => {
		const added = {
			...path,
			steps: path.steps.map((s) =>
				s.position === 1 ? { ...s, reason: "added-by-user" as const } : s,
			),
		};

		expect(skipStep(added, 1, options(false))).toMatchObject({
			kind: "needs-confirmation",
			reason: "Git is a goal skill: skip it only after the user confirms",
		});
	});

	it("skips a prerequisite without asking, changing only that step", () => {
		const result = skipStep(path, 2, options(false));

		expect(result).toEqual({
			ok: true,
			path: {
				...path,
				steps: path.steps.map((s) =>
					s.position === 2 ? { ...s, status: "skipped" } : s,
				),
			},
		});
	});

	it("refuses a step that does not exist", () => {
		expect(skipStep(path, 6, options(true))).toEqual({
			ok: false,
			kind: "no-step",
			reason: `path ${path.id} has no step 6`,
		});
	});
});

describe("setStepStatus (D40)", () => {
	it("sets any step to todo, in progress or done, from any status, and leaves the old path as it was", () => {
		const skipped = markSkipped(path, 5);
		if (skipped === undefined) throw new Error("no step 5");
		const frozen = deepFreeze(structuredClone(skipped));

		const started = setStepStatus(frozen, 5, "in-progress");
		const reopened = setStepStatus(frozen, 5, "todo");
		const done = setStepStatus(frozen, 1, "done");

		expect(started.ok && started.path.steps[4]?.status).toBe("in-progress");
		expect(reopened.ok && reopened.path.steps[4]?.status).toBe("todo");
		expect(done.ok && done.path.steps[0]?.status).toBe("done");
		expect(frozen).toEqual(skipped);
	});

	it("refuses a step that does not exist", () => {
		expect(setStepStatus(path, 6, "done")).toEqual({
			ok: false,
			kind: "no-step",
			reason: `path ${path.id} has no step 6`,
		});
	});
});

describe("completeStep", () => {
	it("marks any step done, or refuses a step that does not exist", () => {
		const done = completeStep(path, 5);

		expect(done.ok && done.path.steps[4]?.status).toBe("done");
		expect(completeStep(path, 6)).toMatchObject({ ok: false, kind: "no-step" });
	});
});
