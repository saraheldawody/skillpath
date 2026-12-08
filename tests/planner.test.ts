import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/client.js";
import { getLatestPath, saveStepStatuses } from "../src/db/paths.js";
import { createProfile } from "../src/db/profiles.js";
import type { SavedPath } from "../src/domain/path.js";
import type { NewProfile } from "../src/domain/profile.js";
import type { LlmClient, LlmRequest, LlmResult } from "../src/llm/client.js";
import { createFakeClient } from "../src/llm/fake-client.js";
import { loadDataset } from "../src/load-data.js";
import { createPlanner, type PlanResult } from "../src/planner.js";

const dataset = loadDataset();

// Real ids: DevOps 177 (a prerequisite of Kubernetes), Docker 13,
// Kubernetes 88, Python 75.

/** A client whose answer waits until the test calls answer(), as a slow AI would. */
function answeringLater(answer: unknown) {
	let answerNow = (): void => {
		throw new Error("the AI was not asked");
	};
	const llm: LlmClient = {
		generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
			return new Promise((resolve) => {
				answerNow = () => {
					const parsed = req.schema.safeParse(answer);
					resolve(
						parsed.success
							? { ok: true, value: parsed.data }
							: { ok: false, error: { kind: "invalid-output", detail: "" } },
					);
				};
			});
		},
		runAgent: async () => ({ ok: false, error: { kind: "disabled" } }),
	};
	return { llm, answer: () => answerNow() };
}

/** A profile who knows Python, so the AI is asked for tips, and its first path. */
async function setup(goal: NewProfile["goal"]) {
	const db = openDatabase(":memory:");
	const profile = createProfile(db, {
		name: "Sam",
		yearsOfExperience: 1,
		weeklyHours: 10,
		skills: [{ skillId: 75, level: 4 }],
		goal,
	});
	const llm = createFakeClient({ answer: { steps: [] } });
	await createPlanner({ db, dataset, llm })(profile, "start-over");
	const first = getLatestPath(db, profile.id);
	if (first === undefined) throw new Error("no first path");
	/** Sets steps' statuses on the first path, as the dropdown does (D40). */
	const setStatuses = (statuses: Record<number, string>) =>
		saveStepStatuses(db, {
			id: first.id,
			steps: first.steps.map((s) => ({
				...s,
				status: (statuses[s.skillId] ??
					s.status) as SavedPath["steps"][number]["status"],
			})),
		});
	return { db, profile, setStatuses };
}

function pathOf(planned: PlanResult | undefined): SavedPath {
	if (planned === undefined || !planned.ok) throw new Error("not planned");
	return planned.path;
}

const stepOf = (path: SavedPath, skillId: number) =>
	path.steps.find((s) => s.skillId === skillId);

describe("createPlanner (D43)", () => {
	it("keeps a step's status changed while the AI answered", async () => {
		const { db, profile, setStatuses } = await setup({
			kind: "stack",
			skillIds: [88, 13],
		});
		const { llm, answer } = answeringLater({ steps: [] });

		const replanning = createPlanner({ db, dataset, llm })(
			profile,
			"keep-work",
		);
		setStatuses({ 177: "done", 13: "in-progress" });
		answer();
		const planned = await replanning;

		const path = pathOf(planned);
		expect(path.version).toBe(2);
		expect(stepOf(path, 177)?.status).toBe("done");
		expect(stepOf(path, 13)?.status).toBe("in-progress");
		expect(planned?.ok && planned.diff.keptDone).toEqual([
			{ skillId: 177, skillName: "DevOps" },
		]);
	});

	it("still applies the AI's tips to the steps nobody changed", async () => {
		const { db, profile, setStatuses } = await setup({
			kind: "stack",
			skillIds: [88, 13],
		});
		const { llm, answer } = answeringLater({
			steps: [
				{
					skillId: 177,
					action: "skip",
					basedOn: "Python",
					reason: "Python scripting covers the DevOps basics",
				},
				{
					skillId: 13,
					action: "shorten",
					hours: 1,
					basedOn: "Python",
					reason: "Python taught you to script your setups",
				},
			],
		});

		const replanning = createPlanner({ db, dataset, llm })(
			profile,
			"keep-work",
		);
		setStatuses({ 13: "in-progress" });
		answer();
		const path = pathOf(await replanning);

		expect(path.meta).toEqual({ source: "ai" });
		expect(stepOf(path, 177)).toMatchObject({ status: "skipped" });
		expect(stepOf(path, 13)).toMatchObject({
			status: "in-progress",
			tip: null,
		});
	});

	it("drops a tip for a step that starts higher since a lower level of it was done meanwhile", async () => {
		const { db, profile, setStatuses } = await setup({
			kind: "project",
			description: "Ship my app in containers",
			skills: [{ skillId: 13, level: 2 }],
		});
		const { llm, answer } = answeringLater({
			steps: [
				{
					skillId: 13,
					action: "shorten",
					hours: 1,
					basedOn: "Python",
					reason: "Python taught you to script your setups",
				},
			],
		});
		// Docker's target goes from level 2 to 4; the AI is asked about the
		// Docker step from level 0.
		const later = {
			...profile,
			goal: {
				kind: "project" as const,
				description: "Ship my app in containers",
				skills: [{ skillId: 13, level: 4 }],
			},
		};

		const replanning = createPlanner({ db, dataset, llm })(later, "keep-work");
		setStatuses({ 13: "done" });
		answer();
		const path = pathOf(await replanning);

		expect(stepOf(path, 13)).toMatchObject({
			fromLevel: 2,
			toLevel: 4,
			status: "todo",
			tip: null,
		});
	});

	it("starts over without the newest path's work when asked to", async () => {
		const { db, profile, setStatuses } = await setup({
			kind: "stack",
			skillIds: [88, 13],
		});
		setStatuses({ 177: "done" });
		const llm = createFakeClient({ answer: { steps: [] } });

		const path = pathOf(
			await createPlanner({ db, dataset, llm })(profile, "start-over"),
		);

		expect(path.steps.map((s) => s.status)).toEqual(
			path.steps.map(() => "todo"),
		);
	});
});
