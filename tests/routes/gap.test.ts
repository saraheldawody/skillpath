import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import type { GapItem } from "../../src/domain/gap.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const missingId = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";

// Real ids from data/skills.json. Nest.js and Next.js sit under Node.js, which
// sits under JavaScript; Kubernetes sits under DevOps.
const id = {
	javascript: 7,
	typescript: 26,
	node: 33,
	nest: 163,
	next: 113,
	docker: 13,
	kubernetes: 88,
};

// Wants Nest.js and Docker at level 3.
const newProfile = {
	name: "Sam",
	yearsOfExperience: 1,
	weeklyHours: 5,
	skills: [],
	goal: { kind: "stack", skillIds: [id.nest, id.docker] },
};

let app: ReturnType<typeof buildApp>;

beforeEach(() => {
	app = buildApp({
		db: openDatabase(":memory:"),
		dataset,
		llm: createFakeClient({ error: { kind: "disabled" } }),
	});
});

afterEach(() => app.close());

async function create(patch: object = {}): Promise<string> {
	const res = await app.inject({
		method: "POST",
		url: "/profiles",
		body: { ...newProfile, ...patch },
	});
	expect(res.statusCode).toBe(201);
	return res.json<{ id: string }>().id;
}

function getGap(profileId: string) {
	return app.inject({ method: "GET", url: `/profiles/${profileId}/gap` });
}

function add(profileId: string, body: object) {
	return app.inject({
		method: "POST",
		url: `/profiles/${profileId}/gap/skills`,
		body,
	});
}

function remove(profileId: string, skillId: number | string) {
	return app.inject({
		method: "DELETE",
		url: `/profiles/${profileId}/gap/skills/${skillId}`,
	});
}

/** One line per gap item, read from a response. */
function brief(res: { json: <T>() => T }): string[] {
	return res
		.json<{ items: GapItem[] }>()
		.items.map(
			(i) => `${i.skillName} ${i.currentLevel}->${i.targetLevel} ${i.reason}`,
		);
}

function messageOf(res: { json: <T>() => T }): string {
	return res.json<{ message: string }>().message;
}

const knowsNothingGap = [
	"JavaScript 0->2 prerequisite",
	"Node.js 0->2 prerequisite",
	"Nest.js 0->3 goal",
	"Docker 0->3 goal",
];

describe("GET /profiles/:id/gap", () => {
	it("gives a user who knows nothing every goal skill and its parents", async () => {
		const res = await getGap(await create());

		expect(res.statusCode).toBe(200);
		expect(brief(res)).toEqual(knowsNothingGap);
		expect(res.json<{ items: GapItem[] }>().items[0]).toEqual({
			skillId: id.javascript,
			skillName: "JavaScript",
			currentLevel: 0,
			targetLevel: 2,
			reason: "prerequisite",
		});
	});

	it("gives an empty gap to a user who already meets the goal", async () => {
		// Nest.js 4 counts as Node.js 3 and JavaScript 2.
		const profileId = await create({
			skills: [
				{ skillId: id.nest, level: 4 },
				{ skillId: id.docker, level: 3 },
			],
		});

		const res = await getGap(profileId);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ items: [] });
	});

	it("works with a role goal", async () => {
		const profileId = await create({
			goal: { kind: "role", roleId: "backend-ts" },
		});

		const items = (await getGap(profileId)).json<{ items: GapItem[] }>().items;

		// 9 role skills, plus JavaScript, SQL and API as parents.
		expect(items).toHaveLength(12);
		expect(items.filter((i) => i.reason === "prerequisite")).toHaveLength(3);
		expect(items.every((i) => i.currentLevel === 0)).toBe(true);
	});

	it("follows changes to the user's skills", async () => {
		const profileId = await create();
		await app.inject({
			method: "PUT",
			url: `/profiles/${profileId}/skills`,
			body: [{ skillId: id.docker, level: 3 }],
		});

		expect(brief(await getGap(profileId))).not.toContain("Docker 0->3 goal");
	});

	it("follows changes to the goal", async () => {
		const profileId = await create();
		await app.inject({
			method: "PUT",
			url: `/profiles/${profileId}/goal`,
			body: { kind: "stack", skillIds: [id.kubernetes] },
		});

		expect(brief(await getGap(profileId))).toEqual([
			"DevOps 0->2 prerequisite",
			"Kubernetes 0->3 goal",
		]);
	});

	it("accepts the profile id in upper case", async () => {
		const profileId = await create();

		expect((await getGap(profileId.toUpperCase())).statusCode).toBe(200);
	});

	it("returns 404 for a profile that does not exist", async () => {
		const res = await getGap(missingId);

		expect(res.statusCode).toBe(404);
		expect(messageOf(res)).toBe(`profile ${missingId} does not exist`);
	});

	it("returns 400 for an id that is not a UUID", async () => {
		expect((await getGap("abc")).statusCode).toBe(400);
	});
});

describe("POST /profiles/:id/gap/skills", () => {
	it("adds a skill with reason added-by-user and returns the new gap", async () => {
		const profileId = await create();

		const res = await add(profileId, { skillId: id.next, targetLevel: 2 });

		expect(res.statusCode).toBe(200);
		expect(brief(res)).toEqual([
			...knowsNothingGap,
			"Next.js 0->2 added-by-user",
		]);
	});

	it("uses target level 3 and adds the skill's parents", async () => {
		const profileId = await create();

		const res = await add(profileId, { skillId: id.kubernetes });

		expect(brief(res).slice(-2)).toEqual([
			"DevOps 0->2 prerequisite",
			"Kubernetes 0->3 added-by-user",
		]);
	});

	it("saves the choice on the profile", async () => {
		const profileId = await create();

		await add(profileId, { skillId: id.next, targetLevel: 2 });

		const profile = await app.inject({
			method: "GET",
			url: `/profiles/${profileId}`,
		});
		expect(profile.json()).toMatchObject({
			gapChoices: [{ choice: "add", skillId: id.next, targetLevel: 2 }],
		});
		expect(brief(await getGap(profileId))).toContain(
			"Next.js 0->2 added-by-user",
		);
	});

	it("brings back a skill the user removed", async () => {
		const profileId = await create();
		await remove(profileId, id.docker);

		const res = await add(profileId, { skillId: id.docker });

		expect(brief(res)).toContain("Docker 0->3 goal");
	});

	it("returns 400 when the user already has the skill at that level, and saves nothing", async () => {
		// TypeScript 4 counts as JavaScript 3.
		const profileId = await create({
			skills: [{ skillId: id.typescript, level: 4 }],
		});

		const res = await add(profileId, {
			skillId: id.javascript,
			targetLevel: 3,
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toEqual({
			statusCode: 400,
			error: "Bad Request",
			message:
				"you already have JavaScript at level 3, which meets target level 3",
		});
		const profile = await app.inject({
			method: "GET",
			url: `/profiles/${profileId}`,
		});
		expect(profile.json()).toMatchObject({ gapChoices: [] });
	});

	it.each<{ label: string; body: object; message: string }>([
		{
			label: "a skill that is not in skills.json",
			body: { skillId: 9999 },
			message: "body/skillId skill 9999 does not exist",
		},
		{
			label: "target level 9",
			body: { skillId: id.docker, targetLevel: 9 },
			message: "body/targetLevel Too big: expected number to be <=5",
		},
		{
			label: "target level 0",
			body: { skillId: id.docker, targetLevel: 0 },
			message: "body/targetLevel Too small: expected number to be >=1",
		},
		{
			label: "no skill id",
			body: { targetLevel: 3 },
			message:
				"body/skillId Invalid input: expected number, received undefined",
		},
		{
			label: "a skill id as text",
			body: { skillId: "13" },
			message: "body/skillId Invalid input: expected number, received string",
		},
		{
			label: "an extra field",
			body: { skillId: id.docker, reason: "goal" },
			message: 'body/ Unrecognized key: "reason"',
		},
	])("returns 400 for $label", async ({ body, message }) => {
		const res = await add(await create(), body);

		expect(res.statusCode).toBe(400);
		expect(messageOf(res)).toBe(message);
	});

	it("returns 404 for a profile that does not exist", async () => {
		const res = await add(missingId, { skillId: id.docker });

		expect(res.statusCode).toBe(404);
	});

	it("returns 400 for an id that is not a UUID", async () => {
		expect((await add("abc", { skillId: id.docker })).statusCode).toBe(400);
	});
});

describe("DELETE /profiles/:id/gap/skills/:skillId", () => {
	it("removes a goal skill and the prerequisites only it needed", async () => {
		const profileId = await create();

		const res = await remove(profileId, id.nest);

		expect(res.statusCode).toBe(200);
		expect(brief(res)).toEqual(["Docker 0->3 goal"]);
	});

	it("removes just the skill when it is a prerequisite", async () => {
		const profileId = await create();

		const res = await remove(profileId, id.javascript);

		expect(brief(res)).toEqual([
			"Node.js 0->2 prerequisite",
			"Nest.js 0->3 goal",
			"Docker 0->3 goal",
		]);
	});

	it("saves the choice, so the skill stays out when the goal changes", async () => {
		const profileId = await create();
		await remove(profileId, id.docker);

		await app.inject({
			method: "PUT",
			url: `/profiles/${profileId}/goal`,
			body: { kind: "stack", skillIds: [id.docker, id.kubernetes] },
		});

		expect(brief(await getGap(profileId))).toEqual([
			"DevOps 0->2 prerequisite",
			"Kubernetes 0->3 goal",
		]);
	});

	it("takes out a skill the user added", async () => {
		const profileId = await create();
		await add(profileId, { skillId: id.next, targetLevel: 2 });

		const res = await remove(profileId, id.next);

		expect(brief(res)).toEqual(knowsNothingGap);
		const profile = await app.inject({
			method: "GET",
			url: `/profiles/${profileId}`,
		});
		expect(profile.json()).toMatchObject({
			gapChoices: [{ choice: "remove", skillId: id.next }],
		});
	});

	it("saves a removal for a skill that is not in the gap, and changes nothing now", async () => {
		const profileId = await create();

		const res = await remove(profileId, id.kubernetes);

		expect(brief(res)).toEqual(knowsNothingGap);
	});

	it("can remove the same skill twice", async () => {
		const profileId = await create();
		await remove(profileId, id.docker);

		const res = await remove(profileId, id.docker);

		expect(res.statusCode).toBe(200);
		expect(brief(res)).not.toContain("Docker 0->3 goal");
	});

	it.each<{ label: string; skillId: string; message: string }>([
		{
			label: "a skill that is not in skills.json",
			skillId: "9999",
			message: "params/skillId skill 9999 does not exist",
		},
		{
			label: "a skill id that is not a number",
			skillId: "abc",
			message: "params/skillId Invalid input: expected number, received NaN",
		},
		{
			label: "skill id 0",
			skillId: "0",
			message: "params/skillId Too small: expected number to be >0",
		},
		{
			label: "skill id 1.5",
			skillId: "1.5",
			message: "params/skillId Invalid input: expected int, received number",
		},
	])("returns 400 for $label", async ({ skillId, message }) => {
		const res = await remove(await create(), skillId);

		expect(res.statusCode).toBe(400);
		expect(messageOf(res)).toBe(message);
	});

	it("returns 404 for a profile that does not exist", async () => {
		const res = await remove(missingId, id.docker);

		expect(res.statusCode).toBe(404);
	});

	it("returns 400 for an id that is not a UUID", async () => {
		expect((await remove("abc", id.docker)).statusCode).toBe(400);
	});
});
