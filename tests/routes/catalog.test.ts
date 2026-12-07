import { afterEach, describe, expect, it } from "vitest";
import type { AiStatus } from "../../src/api/schemas.js";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";

const dataset = loadDataset();
const apps: ReturnType<typeof buildApp>[] = [];

function start(aiStatus?: AiStatus) {
	const app = buildApp({
		db: openDatabase(":memory:"),
		dataset,
		llm: createFakeClient({ error: { kind: "disabled" } }),
		...(aiStatus === undefined ? {} : { aiStatus }),
	});
	apps.push(app);
	return app;
}

afterEach(async () => {
	await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe("GET /status (D32)", () => {
	it.each(["on", "off"] as const)("says AI is %s", async (ai) => {
		const res = await start(ai).inject({ method: "GET", url: "/status" });

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ ai });
	});

	it("says off when the app is not told", async () => {
		const res = await start().inject({ method: "GET", url: "/status" });

		expect(res.json()).toEqual({ ai: "off" });
	});
});

describe("GET /catalog (D32)", () => {
	it("lists every skill and role, by name from A to Z", async () => {
		const res = await start().inject({ method: "GET", url: "/catalog" });
		const { skills, roles } = res.json<{
			skills: { id: number; name: string }[];
			roles: { id: string; name: string }[];
		}>();

		expect(res.statusCode).toBe(200);
		expect(skills).toHaveLength(dataset.skills.length);
		expect(roles).toHaveLength(dataset.roles.length);
		expect(skills).toContainEqual({ id: 13, name: "Docker" });
		const sorted = (names: string[]) =>
			names.toSorted(new Intl.Collator("en").compare);
		expect(skills.map((s) => s.name)).toEqual(
			sorted(skills.map((s) => s.name)),
		);
		expect(roles.map((r) => r.name)).toEqual(sorted(roles.map((r) => r.name)));
		// Only what the pickers need: no levels, hours or prerequisites.
		expect(Object.keys(skills[0] ?? {})).toEqual(["id", "name"]);
		expect(Object.keys(roles[0] ?? {})).toEqual(["id", "name"]);
	});
});
