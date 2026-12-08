import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const missingId = "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60";

// Skill ids from data/skills.json: 7 JavaScript, 26 TypeScript, 33 Node.js.
const newProfile = {
	name: "Sam",
	yearsOfExperience: 3,
	weeklyHours: 10,
	skills: [
		{ skillId: 7, level: 3 },
		{ customName: "Deno", level: 2 },
	],
	goal: { kind: "role", roleId: "backend-ts" },
};

const goals = {
	role: { kind: "role", roleId: "devops" },
	stack: { kind: "stack", skillIds: [26, 33] },
	project: { kind: "project", description: "A chat app", skills: [] },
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

function post(body?: object) {
	return app.inject({ method: "POST", url: "/profiles", ...withBody(body) });
}

function get(id: string) {
	return app.inject({ method: "GET", url: `/profiles/${id}` });
}

function put(id: string, part: "skills" | "goal" | "about", body?: object) {
	return app.inject({
		method: "PUT",
		url: `/profiles/${id}/${part}`,
		...withBody(body),
	});
}

/** Leaves the body out when there is none, to test requests without one. */
function withBody(body: object | undefined) {
	return body === undefined ? {} : { body };
}

async function create(body: object = newProfile): Promise<string> {
	const res = await post(body);
	expect(res.statusCode).toBe(201);
	return res.json<{ id: string }>().id;
}

function messageOf(res: { json: <T>() => T }): string {
	return res.json<{ message: string }>().message;
}

describe("POST /profiles", () => {
	it("creates a profile and returns it with an id and its location", async () => {
		const res = await post(newProfile);

		expect(res.statusCode).toBe(201);
		const profile = res.json<{ id: string }>();
		expect(profile).toEqual({
			id: expect.any(String),
			...newProfile,
			gapChoices: [],
		});
		expect(res.headers.location).toBe(`/profiles/${profile.id}`);
	});

	it.each(Object.entries(goals))(
		"creates a profile with a %s goal",
		async (_kind, goal) => {
			const res = await post({ ...newProfile, goal });

			expect(res.statusCode).toBe(201);
			expect(res.json()).toMatchObject({ goal });
		},
	);

	it("creates a profile with no skills", async () => {
		const res = await post({ ...newProfile, skills: [] });

		expect(res.statusCode).toBe(201);
		expect(res.json()).toMatchObject({ skills: [] });
	});

	it("trims spaces around the name and custom skill names", async () => {
		const res = await post({
			...newProfile,
			name: "  Sam  ",
			skills: [{ customName: " Deno ", level: 2 }],
		});

		expect(res.json()).toMatchObject({
			name: "Sam",
			skills: [{ customName: "Deno", level: 2 }],
		});
	});

	it("returns 400 for a skill level of 9", async () => {
		const res = await post({
			...newProfile,
			skills: [{ skillId: 7, level: 9 }],
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toMatchObject({
			statusCode: 400,
			error: "Bad Request",
			message: "body/skills/0/level Too big: expected number to be <=5",
		});
	});

	// Each bad body is rejected, and the message starts with the path to the bad value.
	it.each<{ label: string; body: object | undefined; path: string }>([
		{ label: "no body", body: undefined, path: "body/" },
		{ label: "a list instead of an object", body: [], path: "body/" },
		{
			label: "a missing name",
			body: { ...newProfile, name: undefined },
			path: "body/name",
		},
		{
			label: "a name of only spaces",
			body: { ...newProfile, name: "   " },
			path: "body/name",
		},
		{
			label: "a name of 101 characters",
			body: { ...newProfile, name: "x".repeat(101) },
			path: "body/name",
		},
		{
			label: "61 years of experience",
			body: { ...newProfile, yearsOfExperience: 61 },
			path: "body/yearsOfExperience",
		},
		{
			label: "0 weekly hours",
			body: { ...newProfile, weeklyHours: 0 },
			path: "body/weeklyHours",
		},
		{
			label: "169 weekly hours",
			body: { ...newProfile, weeklyHours: 169 },
			path: "body/weeklyHours",
		},
		{
			label: "an id chosen by the client",
			body: { ...newProfile, id: missingId },
			path: "body",
		},
		{
			label: "a skill level of 0",
			body: { ...newProfile, skills: [{ skillId: 7, level: 0 }] },
			path: "body/skills/0/level",
		},
		{
			label: "a skill level of 2.5",
			body: { ...newProfile, skills: [{ skillId: 7, level: 2.5 }] },
			path: "body/skills/0",
		},
		{
			label: "a skill level as text",
			body: { ...newProfile, skills: [{ skillId: 7, level: "3" }] },
			path: "body/skills/0",
		},
		{
			label: "a skill with both an id and a custom name",
			body: {
				...newProfile,
				skills: [{ skillId: 7, customName: "JS", level: 3 }],
			},
			path: "body/skills/0",
		},
		{
			label: "the same skill twice",
			body: {
				...newProfile,
				skills: [
					{ skillId: 7, level: 3 },
					{ skillId: 7, level: 4 },
				],
			},
			path: "body/skills/1",
		},
		{
			label: "a missing goal",
			body: { ...newProfile, goal: undefined },
			path: "body/goal",
		},
		{
			label: "an unknown goal kind",
			body: { ...newProfile, goal: { kind: "job", roleId: "devops" } },
			path: "body/goal",
		},
		{
			label: "a stack goal with no skills",
			body: { ...newProfile, goal: { kind: "stack", skillIds: [] } },
			path: "body/goal/skillIds",
		},
		{
			label: "a skill id that is not in skills.json",
			body: { ...newProfile, skills: [{ skillId: 9999, level: 3 }] },
			path: "body/skills/0/skillId skill 9999 does not exist",
		},
		{
			label: "a role that is not in roles.json",
			body: { ...newProfile, goal: { kind: "role", roleId: "chef" } },
			path: 'body/goal/roleId role "chef" does not exist',
		},
		{
			label: "a stack goal skill that is not in skills.json",
			body: { ...newProfile, goal: { kind: "stack", skillIds: [26, 9999] } },
			path: "body/goal/skillIds/1 skill 9999 does not exist",
		},
	])("returns 400 for $label", async ({ body, path }) => {
		const res = await post(body);

		expect(res.statusCode).toBe(400);
		expect(messageOf(res).startsWith(path)).toBe(true);
	});

	it("reports a skill id of 0 once, as a bad number", async () => {
		const res = await post({
			...newProfile,
			skills: [{ skillId: 0, level: 3 }],
			goal: { kind: "stack", skillIds: [0] },
		});

		expect(messageOf(res)).toBe(
			"body/skills/0/skillId Too small: expected number to be >0, " +
				"body/goal/skillIds/0 Too small: expected number to be >0",
		);
	});

	it("reports every unknown skill and role in one response", async () => {
		const res = await post({
			...newProfile,
			skills: [{ skillId: 9999, level: 3 }],
			goal: { kind: "role", roleId: "chef" },
		});

		expect(messageOf(res)).toBe(
			"body/skills/0/skillId skill 9999 does not exist, " +
				'body/goal/roleId role "chef" does not exist (known roles: ' +
				"backend-ts, frontend-react, devops, data-engineer, ai-engineer, " +
				"mobile-flutter, backend-java-spring, backend-python-fastapi)",
		);
	});
});

describe("GET /profiles/:id", () => {
	it("reads back the profile that was created", async () => {
		const id = await create();

		const res = await get(id);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ id, ...newProfile, gapChoices: [] });
	});

	it("accepts the id in upper case", async () => {
		const id = await create();

		const res = await get(id.toUpperCase());

		expect(res.statusCode).toBe(200);
		expect(res.json()).toMatchObject({ id });
	});

	it("returns each profile's own data", async () => {
		const first = await create();
		const second = await create({ ...newProfile, name: "Alex" });

		expect((await get(first)).json()).toMatchObject({ name: "Sam" });
		expect((await get(second)).json()).toMatchObject({ name: "Alex" });
	});

	it("returns 404 for an id that does not exist", async () => {
		const res = await get(missingId);

		expect(res.statusCode).toBe(404);
		expect(res.json()).toEqual({
			statusCode: 404,
			error: "Not Found",
			message: `profile ${missingId} does not exist`,
		});
	});

	it("returns 400 for an id that is not a UUID", async () => {
		const res = await get("abc");

		expect(res.statusCode).toBe(400);
		expect(messageOf(res)).toBe("params/id Invalid UUID");
	});
});

describe("PUT /profiles/:id/skills", () => {
	it("replaces the whole skill list", async () => {
		const id = await create();
		const skills = [
			{ skillId: 26, level: 2 },
			{ customName: "Bun", level: 1 },
			{ skillId: 33, level: 1 },
		];

		const res = await put(id, "skills", skills);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ id, ...newProfile, skills, gapChoices: [] });
		expect((await get(id)).json()).toEqual({
			id,
			...newProfile,
			skills,
			gapChoices: [],
		});
	});

	it("can raise the level of a skill the profile already has", async () => {
		const id = await create();
		const skills = [{ skillId: 7, level: 5 }];

		expect((await put(id, "skills", skills)).json()).toMatchObject({ skills });
	});

	it("accepts an empty list", async () => {
		const id = await create();

		const res = await put(id, "skills", []);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toMatchObject({ skills: [] });
	});

	it("leaves the other profiles alone", async () => {
		const first = await create();
		const second = await create();

		await put(first, "skills", []);

		expect((await get(second)).json()).toMatchObject({
			skills: newProfile.skills,
		});
	});

	it("returns 400 for a skill level of 9 and keeps the old list", async () => {
		const id = await create();

		const res = await put(id, "skills", [{ skillId: 26, level: 9 }]);

		expect(res.statusCode).toBe(400);
		expect(messageOf(res)).toBe(
			"body/0/level Too big: expected number to be <=5",
		);
		expect((await get(id)).json()).toMatchObject({
			skills: newProfile.skills,
		});
	});

	it.each<{ label: string; body: object | undefined; message: string }>([
		{
			label: "the same custom skill twice, in any case",
			body: [
				{ customName: "Deno", level: 2 },
				{ customName: "deno", level: 3 },
			],
			message: "body/1 this skill is listed more than once",
		},
		{
			label: "a skill id that is not in skills.json",
			body: [{ skillId: 9999, level: 2 }],
			message: "body/0/skillId skill 9999 does not exist",
		},
		{
			label: "the list wrapped in an object",
			body: { skills: [] },
			message: "body/ Invalid input: expected array, received object",
		},
		{
			label: "no body",
			body: undefined,
			message: "body/ Invalid input: expected array, received null",
		},
	])("returns 400 for $label", async ({ body, message }) => {
		const id = await create();

		const res = await put(id, "skills", body);

		expect(res.statusCode).toBe(400);
		expect(messageOf(res)).toBe(message);
	});

	it("returns 404 for a profile that does not exist", async () => {
		const res = await put(missingId, "skills", [{ skillId: 26, level: 2 }]);

		expect(res.statusCode).toBe(404);
		expect(messageOf(res)).toBe(`profile ${missingId} does not exist`);
	});

	it("returns 400 for an id that is not a UUID", async () => {
		expect((await put("abc", "skills", [])).statusCode).toBe(400);
	});
});

describe("PUT /profiles/:id/about (D35)", () => {
	const about = { name: "Sam B", yearsOfExperience: 4, weeklyHours: 6 };
	const oldAbout = { name: "Sam", yearsOfExperience: 3, weeklyHours: 10 };

	it("sets name, years and hours, and keeps the skills and goal", async () => {
		const id = await create();

		const res = await put(id, "about", about);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ id, ...newProfile, ...about, gapChoices: [] });
		expect((await get(id)).json()).toEqual(res.json());
	});

	it("trims spaces around the name", async () => {
		const id = await create();

		const res = await put(id, "about", { ...about, name: "  Sam B  " });

		expect(res.json()).toMatchObject({ name: "Sam B" });
	});

	it("leaves the other profiles alone", async () => {
		const first = await create();
		const second = await create();

		await put(first, "about", about);

		expect((await get(second)).json()).toMatchObject(oldAbout);
	});

	it("leaves the saved path's hours alone until the path is planned again", async () => {
		const id = await create();
		const path = (url = "") => `/profiles/${id}/path${url}`;
		await app.inject({ method: "POST", url: path() });

		await put(id, "about", about);
		const before = await app.inject({ method: "GET", url: path() });
		const after = await app.inject({ method: "POST", url: path("/replan") });

		expect(before.json()).toMatchObject({ weeklyHours: 10 });
		const replanned = after.json<{
			weeklyHours: number;
			totalHours: number;
			weeks: number;
		}>();
		expect(replanned.weeklyHours).toBe(6);
		expect(replanned.weeks).toBe(Math.ceil(replanned.totalHours / 6));
	});

	it.each<{ label: string; body: object | undefined; message: string }>([
		{
			label: "an empty name",
			body: { ...about, name: "  " },
			message: "body/name",
		},
		{
			label: "a name of 101 characters",
			body: { ...about, name: "a".repeat(101) },
			message: "body/name",
		},
		{
			label: "-1 years",
			body: { ...about, yearsOfExperience: -1 },
			message: "body/yearsOfExperience",
		},
		{
			label: "61 years",
			body: { ...about, yearsOfExperience: 61 },
			message: "body/yearsOfExperience",
		},
		{
			label: "2.5 years",
			body: { ...about, yearsOfExperience: 2.5 },
			message: "body/yearsOfExperience",
		},
		{
			label: "0 hours a week",
			body: { ...about, weeklyHours: 0 },
			message: "body/weeklyHours",
		},
		{
			label: "169 hours a week",
			body: { ...about, weeklyHours: 169 },
			message: "body/weeklyHours",
		},
		{
			label: "hours as text",
			body: { ...about, weeklyHours: "6" },
			message: "body/weeklyHours",
		},
		{
			label: "no hours",
			body: { name: "Sam B", yearsOfExperience: 4 },
			message: "body/weeklyHours",
		},
		{
			label: "skills, which have their own route",
			body: { ...about, skills: [] },
			message: "body",
		},
		{ label: "no body", body: undefined, message: "body/" },
	])(
		"returns 400 for $label and keeps the old values",
		async ({ body, message }) => {
			const id = await create();

			const res = await put(id, "about", body);

			expect(res.statusCode).toBe(400);
			expect(messageOf(res).startsWith(message)).toBe(true);
			expect((await get(id)).json()).toMatchObject(oldAbout);
		},
	);

	it("returns 404 for a profile that does not exist", async () => {
		const res = await put(missingId, "about", about);

		expect(res.statusCode).toBe(404);
		expect(messageOf(res)).toBe(`profile ${missingId} does not exist`);
	});

	it("returns 400 for an id that is not a UUID", async () => {
		expect((await put("abc", "about", about)).statusCode).toBe(400);
	});
});

describe("PUT /profiles/:id/goal", () => {
	it.each(Object.entries(goals))("sets a %s goal", async (_kind, goal) => {
		const id = await create();

		const res = await put(id, "goal", goal);

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ id, ...newProfile, goal, gapChoices: [] });
		expect((await get(id)).json()).toMatchObject({ goal });
	});

	it("leaves the other profiles alone", async () => {
		const first = await create();
		const second = await create();

		await put(first, "goal", goals.stack);

		expect((await get(second)).json()).toMatchObject({
			goal: newProfile.goal,
		});
	});

	it.each<{ label: string; body: object | undefined; message: string }>([
		{
			label: "an unknown kind",
			body: { kind: "job", roleId: "devops" },
			message: "body/kind",
		},
		{
			label: "a field from another kind",
			body: { kind: "role", roleId: "devops", skillIds: [26] },
			message: "body",
		},
		{
			label: "a project goal with an empty description",
			body: { kind: "project", description: "  ", skills: [] },
			message: "body/description",
		},
		{
			label: "a role that is not in roles.json",
			body: { kind: "role", roleId: "chef" },
			message: 'body/roleId role "chef" does not exist (known roles: ',
		},
		{
			label: "a stack goal skill that is not in skills.json",
			body: { kind: "stack", skillIds: [26, 9999] },
			message: "body/skillIds/1 skill 9999 does not exist",
		},
		{
			label: "a project goal skill that is not in skills.json",
			body: {
				kind: "project",
				description: "A chat app",
				skills: [
					{ skillId: 26, level: 3 },
					{ skillId: 9999, level: 3 },
				],
			},
			message: "body/skills/1/skillId skill 9999 does not exist",
		},
		{
			label: "a project goal skill at level 6",
			body: {
				kind: "project",
				description: "A chat app",
				skills: [{ skillId: 26, level: 6 }],
			},
			message: "body/skills/0/level",
		},
		{
			label: "a project goal with the old skillIds field",
			body: { kind: "project", description: "A chat app", skillIds: [26] },
			message: "body",
		},
		{ label: "no body", body: undefined, message: "body/" },
	])(
		"returns 400 for $label and keeps the old goal",
		async ({ body, message }) => {
			const id = await create();

			const res = await put(id, "goal", body);

			expect(res.statusCode).toBe(400);
			expect(messageOf(res).startsWith(message)).toBe(true);
			expect((await get(id)).json()).toMatchObject({ goal: newProfile.goal });
		},
	);

	it("returns 404 for a profile that does not exist", async () => {
		const res = await put(missingId, "goal", goals.role);

		expect(res.statusCode).toBe(404);
		expect(messageOf(res)).toBe(`profile ${missingId} does not exist`);
	});

	it("returns 400 for an id that is not a UUID", async () => {
		expect((await put("abc", "goal", goals.role)).statusCode).toBe(400);
	});
});
