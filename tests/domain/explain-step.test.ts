import { describe, expect, it } from "vitest";
import { explainStep } from "../../src/domain/explain-step.js";
import { orderData, savedPathFor } from "./saved-path.js";

// Git, DevOps, Linux, Docker, Kubernetes. Docker needs Linux (a prereq pair),
// Kubernetes needs DevOps (its parent) and Docker; Git needs nothing.
const path = savedPathFor({ kind: "stack", skillIds: [88, 13, 204, 233] });

const explain = (position: number, start = path) =>
	explainStep(start, position, orderData);

describe("explainStep (D28)", () => {
	it("explains a goal step between the step it needs and the step that needs it", () => {
		expect(explain(4)).toEqual({
			...path.steps[3],
			skillName: "Docker",
			neededFor: [],
			needsFirst: ["Linux"],
			unlocks: ["Kubernetes"],
			why: "Your goal needs Docker at level 3, and you are at level 0.",
			whyHere:
				"It comes after Linux, which it needs, and before Kubernetes, which needs it.",
		});
	});

	it("names every step a step needs first, by direct links only", () => {
		expect(explain(5)).toMatchObject({
			needsFirst: ["DevOps", "Docker"],
			unlocks: [],
			whyHere: "It comes after DevOps and Docker, which it needs.",
		});
	});

	it("says which goal steps a prerequisite is for", () => {
		expect(explain(2)).toMatchObject({
			reason: "prerequisite",
			neededFor: ["Kubernetes"],
			unlocks: ["Kubernetes"],
			why: "Kubernetes needs DevOps first, at level 2, and you are at level 0.",
			whyHere: "It comes before Kubernetes, which needs it.",
		});
	});

	it("counts goal steps a prerequisite leads to through other steps", () => {
		// DevOps -> Azure -> Azure DevOps, all parents.
		const azure = savedPathFor({ kind: "stack", skillIds: [1491] });

		expect(explain(1, azure)).toMatchObject({
			skillName: "DevOps",
			neededFor: ["Azure DevOps"],
			unlocks: ["Azure"],
			why: "Azure DevOps needs DevOps first, at level 2, and you are at level 0.",
		});
	});

	it("names every goal step that needs a prerequisite and every step it unlocks", () => {
		const twoGoals = savedPathFor({ kind: "stack", skillIds: [88, 97] });

		expect(explain(1, twoGoals)).toMatchObject({
			skillName: "DevOps",
			neededFor: ["Bash", "Kubernetes"],
			why: "Bash and Kubernetes need DevOps first, at level 2, and you are at level 0.",
			whyHere: "It comes before Bash and Kubernetes, which need it.",
		});
	});

	it("says a step with no links can move anywhere", () => {
		expect(explain(1)).toMatchObject({
			skillName: "Git",
			needsFirst: [],
			unlocks: [],
			whyHere:
				"No other step has to come before or after it, so it can move anywhere.",
		});
	});

	it("explains a skill the user added, and a prerequisite no goal step needs", () => {
		const edited = {
			...path,
			steps: path.steps
				.filter((s) => s.position <= 3)
				.map((s) =>
					s.position === 3
						? { ...s, reason: "added-by-user" as const, fromLevel: 1 }
						: s,
				),
		};

		expect(explain(3, edited)?.why).toBe(
			"You added Linux to your goal at level 3, and you are at level 1.",
		);
		expect(explain(2, edited)?.why).toBe(
			"DevOps is a prerequisite at level 2, and you are at level 0.",
		);
	});

	it("follows the saved order after a move", () => {
		const moved = {
			...path,
			steps: path.steps.map((s) => ({
				...s,
				position: s.position === 1 ? 5 : s.position - 1,
			})),
		};

		expect(explain(4, moved)).toMatchObject({
			skillName: "Kubernetes",
			needsFirst: ["DevOps", "Docker"],
		});
	});

	it("returns undefined for a step that does not exist", () => {
		expect(explain(6)).toBeUndefined();
	});
});
