import { describe, expect, it } from "vitest";
import { buildGraph } from "../../src/domain/graph.js";
import type { PathStep } from "../../src/domain/path.js";
import {
	applyPathTips,
	checkPathTips,
	type KnownSkill,
	knownSkills,
	type PathTipsAnswer,
	pathTipsAnswerSchema,
	type StepChange,
	shortenedHours,
	tipsThatStillFit,
} from "../../src/domain/path-tips.js";
import { loadDataset } from "../../src/load-data.js";

const graph = buildGraph(loadDataset().skills);

// Real ids: DevOps 177, Docker 13, Kubernetes 88 (under DevOps), Terraform 152,
// Bash 97, Python 75, Linux 204.
const steps: PathStep[] = [
	{ skillId: 177, fromLevel: 0, toLevel: 2, hours: 16, reason: "prerequisite" },
	{ skillId: 13, fromLevel: 0, toLevel: 3, hours: 24, reason: "goal" },
	{ skillId: 88, fromLevel: 1, toLevel: 3, hours: 30, reason: "goal" },
	{
		skillId: 152,
		fromLevel: 0,
		toLevel: 3,
		hours: 24,
		reason: "added-by-user",
	},
	{ skillId: 97, fromLevel: 1, toLevel: 2, hours: 1, reason: "prerequisite" },
];

const known: KnownSkill[] = [
	{ name: "Python", level: 4, skillId: 75 },
	{ name: "Linux", level: 2, skillId: 204 },
	{ name: "Ansible", level: 1, skillId: undefined },
	{ name: "docker", level: 1, skillId: 13 },
];

type Item = PathTipsAnswer["steps"][number];

const check = (...items: Item[]) =>
	checkPathTips({ steps: items }, steps, known);

const shorten = (skillId: number, hours: number, basedOn = "Linux"): Item => ({
	skillId,
	action: "shorten",
	hours,
	basedOn,
	reason: `You know ${basedOn}, so this goes faster`,
});

const skip = (skillId: number, basedOn = "Python"): Item => ({
	skillId,
	action: "skip",
	basedOn,
	reason: `${basedOn} covers this`,
});

describe("pathTipsAnswerSchema", () => {
	it("accepts a keep with nothing else, and a full shorten", () => {
		const parsed = pathTipsAnswerSchema.safeParse({
			steps: [{ skillId: 13, action: "keep" }, shorten(88, 20)],
		});

		expect(parsed.success).toBe(true);
	});

	it("rejects an action other than keep, shorten or skip", () => {
		const parsed = pathTipsAnswerSchema.safeParse({
			steps: [{ skillId: 13, action: "drop" }],
		});

		expect(parsed.success).toBe(false);
	});
});

describe("knownSkills", () => {
	it("names graph skills as the graph does, and custom skills as written", () => {
		expect(
			knownSkills(
				[
					{ skillId: 75, level: 4 },
					{ customName: "Ansible", level: 1 },
					{ customName: "docker", level: 2 },
				],
				graph,
			),
		).toEqual([
			{ name: "Python", level: 4, skillId: 75 },
			{ name: "Ansible", level: 1, skillId: undefined },
			{ name: "docker", level: 2, skillId: 13 },
		]);
	});

	it("leaves out a skill id the graph does not have", () => {
		expect(knownSkills([{ skillId: 9999, level: 3 }], graph)).toEqual([]);
	});
});

describe("shortenedHours (D21)", () => {
	it.each<{ planned: number; proposed: number | undefined; hours: unknown }>([
		{ planned: 24, proposed: 16, hours: 16 },
		{ planned: 24, proposed: 5, hours: 12 },
		{ planned: 25, proposed: 0, hours: 13 },
		{ planned: 24, proposed: -3, hours: 12 },
		{ planned: 24, proposed: 15.2, hours: 16 },
		{ planned: 24, proposed: 23.5, hours: undefined },
		{ planned: 24, proposed: 24, hours: undefined },
		{ planned: 24, proposed: 30, hours: undefined },
		{ planned: 1, proposed: 0, hours: undefined },
		{ planned: 2, proposed: 1, hours: 1 },
		{ planned: 24, proposed: undefined, hours: undefined },
	])(
		"$planned hours, $proposed proposed: $hours",
		({ planned, proposed, hours }) => {
			expect(shortenedHours(planned, proposed)).toBe(hours);
		},
	);
});

describe("checkPathTips (D21)", () => {
	it("keeps a shorten based on the user's skill, with the reason tidied", () => {
		const changes = check({
			...shorten(88, 20),
			reason: `  You know Linux,\n so  ${"x".repeat(300)}`,
		});

		expect([...changes]).toEqual([
			[
				88,
				{
					action: "shorten",
					hours: 20,
					reason: `You know Linux, so ${"x".repeat(181)}`,
				},
			],
		]);
	});

	it("cuts a shorten of more than half to half the hours", () => {
		expect(check(shorten(13, 4)).get(13)).toMatchObject({ hours: 12 });
	});

	it("drops a shorten that does not lower the hours, has no hours, or is for a 1-hour step", () => {
		expect(
			check(
				shorten(13, 24),
				{ ...shorten(88, 0), hours: undefined },
				shorten(97, 0),
			).size,
		).toBe(0);
	});

	it("matches basedOn ignoring case and spaces, and the name in the reason ignoring case", () => {
		const changes = check({
			skillId: 88,
			action: "shorten",
			hours: 20,
			basedOn: "  linux ",
			reason: "LINUX makes this easier",
		});

		expect(changes.get(88)).toMatchObject({ action: "shorten", hours: 20 });
	});

	it("drops a tip based on a skill the user does not have, or with no basedOn", () => {
		expect(
			check(shorten(88, 20, "Go"), { ...shorten(13, 20), basedOn: undefined })
				.size,
		).toBe(0);
	});

	it("drops a tip whose reason does not name its basedOn skill", () => {
		expect(
			check(
				{ ...shorten(88, 20), reason: "You know Python, so this is fast" },
				{ ...shorten(13, 20), reason: undefined },
			).size,
		).toBe(0);
	});

	it("drops a tip based on the step's own skill, also through a custom name", () => {
		expect(check(shorten(13, 20, "docker")).size).toBe(0);
	});

	it("keeps a tip based on a custom skill the graph does not have", () => {
		expect(check(shorten(13, 20, "Ansible")).get(13)).toMatchObject({
			action: "shorten",
		});
	});

	it("skips a prerequisite step when the basedOn skill reaches its target level", () => {
		expect([...check(skip(177, "Python"))]).toEqual([
			[177, { action: "skip", reason: "Python covers this" }],
		]);
		expect(check(skip(177, "Linux")).get(177)?.action).toBe("skip");
	});

	it("never skips a goal step or a step the user added, and does not shorten them instead", () => {
		expect(check(skip(13), skip(88), skip(152)).size).toBe(0);
	});

	it("does not skip a prerequisite when the basedOn skill is below its target level", () => {
		expect(check(skip(177, "Ansible")).size).toBe(0);
	});

	it("ignores steps the AI made up, and keeps the first answer for a step", () => {
		const changes = check(
			shorten(9999, 1),
			{ skillId: 13, action: "keep" },
			shorten(13, 12),
			shorten(88, 20),
			shorten(88, 15),
		);

		expect([...changes.keys()]).toEqual([88]);
		expect(changes.get(88)).toMatchObject({ hours: 20 });
	});

	it("changes nothing for keep, even with hours, basedOn and a reason", () => {
		expect(check({ ...shorten(88, 20), action: "keep" }).size).toBe(0);
	});
});

describe("applyPathTips", () => {
	const changes = check(skip(177), shorten(13, 12), shorten(88, 20));

	it("gives shortened steps their new hours and skipped steps status skipped, in the same order", () => {
		const tipped = applyPathTips(steps, changes, 10);

		expect(tipped.steps.map((s) => [s.skillId, s.hours, s.status])).toEqual([
			[177, 16, "skipped"],
			[13, 12, "todo"],
			[88, 20, "todo"],
			[152, 24, "todo"],
			[97, 1, "todo"],
		]);
		expect(tipped.steps[0]?.tip).toEqual({
			action: "skip",
			reason: "Python covers this",
		});
		expect(tipped.steps[1]?.tip).toEqual({
			action: "shorten",
			reason: "You know Linux, so this goes faster",
			plannedHours: 24,
		});
		expect(tipped.steps[3]?.tip).toBeNull();
	});

	it("counts the new hours, without skipped steps, in the total and the weeks", () => {
		// Docker 12 + Kubernetes 20 + Terraform 24 + Bash 1 = 57 hours, at 10 a week.
		expect(applyPathTips(steps, changes, 10)).toMatchObject({
			totalHours: 57,
			weeks: 6,
		});
	});

	it("keeps the path as it is without changes", () => {
		const tipped = applyPathTips(steps, new Map(), 10);

		expect(tipped.steps).toEqual(
			steps.map((s) => ({ ...s, status: "todo", tip: null })),
		);
		expect(tipped).toMatchObject({ totalHours: 95, weeks: 10 });
	});

	it("leaves a done step done, with no tip, even with a change for it (D26)", () => {
		const carried = steps.map((s) =>
			s.skillId === 13 ? { ...s, status: "done" as const } : s,
		);

		const tipped = applyPathTips(carried, changes, 10);

		expect(tipped.steps[1]).toMatchObject({
			skillId: 13,
			hours: 24,
			status: "done",
			tip: null,
		});
		// Its 24 done hours still count in the total: 24 + 20 + 24 + 1.
		expect(tipped.totalHours).toBe(69);
	});

	it("leaves a step in progress in progress, with no tip, even with a change for it (D40)", () => {
		const carried = steps.map((s) =>
			s.skillId === 177 || s.skillId === 13
				? { ...s, status: "in-progress" as const }
				: s,
		);

		const tipped = applyPathTips(carried, changes, 10);

		expect(tipped.steps.slice(0, 2)).toMatchObject([
			{ skillId: 177, hours: 16, status: "in-progress", tip: null },
			{ skillId: 13, hours: 24, status: "in-progress", tip: null },
		]);
		// Not skipped, so DevOps's 16 hours count: 16 + 24 + 20 + 24 + 1.
		expect(tipped.totalHours).toBe(85);
	});

	it("keeps the step's other fields, such as its name", () => {
		const named = [
			{
				skillId: 13,
				skillName: "Docker",
				fromLevel: 0,
				toLevel: 3,
				hours: 24,
				reason: "goal" as const,
			},
		];

		expect(applyPathTips(named, changes, 10).steps[0]?.skillName).toBe(
			"Docker",
		);
	});
});

describe("tipsThatStillFit (D43)", () => {
	const skip: StepChange = { action: "skip", reason: "Python covers it" };
	const shorten: StepChange = {
		action: "shorten",
		hours: 12,
		reason: "Ansible helps",
	};
	const changes = new Map<number, StepChange>([
		[177, skip],
		[13, shorten],
	]);
	const asked = [
		{ skillId: 177, fromLevel: 0, hours: 16 },
		{ skillId: 13, fromLevel: 0, hours: 24 },
	];

	it("keeps every change when the steps are as the AI saw them", () => {
		const now = asked.map((step) => ({ ...step, status: "todo" as const }));

		expect(tipsThatStillFit(changes, asked, now)).toEqual(changes);
	});

	it("drops the change of a step done or in progress meanwhile, or gone from the path", () => {
		expect(
			tipsThatStillFit(changes, asked, [
				{ skillId: 177, fromLevel: 0, hours: 16, status: "done" },
				{ skillId: 13, fromLevel: 0, hours: 24, status: "in-progress" },
			]),
		).toEqual(new Map());
		expect(
			tipsThatStillFit(changes, asked, [
				{ skillId: 13, fromLevel: 0, hours: 24 },
			]),
		).toEqual(new Map([[13, shorten]]));
	});

	it("drops the change of a step that now starts higher or has other hours", () => {
		expect(
			tipsThatStillFit(changes, asked, [
				{ skillId: 177, fromLevel: 1, hours: 16, status: "todo" },
				{ skillId: 13, fromLevel: 0, hours: 20, status: "todo" },
			]),
		).toEqual(new Map());
	});

	it("drops a change for a step the AI was not asked about", () => {
		const now = [{ skillId: 88, fromLevel: 1, hours: 30 }];

		expect(tipsThatStillFit(new Map([[88, skip]]), asked, now)).toEqual(
			new Map(),
		);
	});
});
