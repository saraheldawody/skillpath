import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { conflictSchema } from "../../src/api/schemas.js";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";
import { createApi, type FetchLike } from "../../src/web/api.js";

// The page's API client against the real routes, through inject: the URLs,
// methods and bodies it sends are the ones the server takes, and every
// answer passes the client's schemas (D32).

const app = buildApp({
	db: openDatabase(":memory:"),
	dataset: loadDataset(),
	llm: createFakeClient({ error: { kind: "disabled" } }),
});

afterAll(() => app.close());

const method = z.enum(["GET", "POST", "PUT", "DELETE"]);

const viaInject: FetchLike = async (url, init) => {
	const res = await app.inject({
		method: method.parse(init.method),
		url,
		...(init.headers === undefined ? {} : { headers: init.headers }),
		...(init.body === undefined ? {} : { payload: init.body }),
	});
	return {
		status: res.statusCode,
		ok: res.statusCode >= 200 && res.statusCode < 300,
		json: async () => res.json(),
	};
};

const api = createApi(viaInject);

/** The value of a result that must be ok. */
function value<T>(
	result: { ok: true; value: T } | { ok: false; message: string },
): T {
	if (!result.ok) throw new Error(`expected ok, got: ${result.message}`);
	return result.value;
}

const names = (steps: readonly { skillName: string; status: string }[]) =>
	steps.map((s) => `${s.skillName}:${s.status}`);

describe("the page's API client against the app (D32)", () => {
	it("creates a profile, builds its path, marks steps, changes the gap and replans", async () => {
		const profile = value(
			await api.createProfile({
				name: "Sam",
				yearsOfExperience: 2,
				weeklyHours: 10,
				skills: [{ skillId: 204, level: 2 }],
				goal: { kind: "stack", skillIds: [13, 88] },
			}),
		);

		// No path yet: a 404, and the page builds one.
		expect(await api.getPath(profile.id)).toMatchObject({
			ok: false,
			status: 404,
		});
		const built = value(await api.buildPath(profile.id));
		expect(names(built.steps)).toEqual([
			"DevOps:todo",
			"Docker:todo",
			"Kubernetes:todo",
		]);
		expect(value(await api.getPath(profile.id)).id).toBe(built.id);
		expect(
			value(await api.gap(profile.id)).map((item) => item.skillName),
		).toEqual(["Docker", "DevOps", "Kubernetes"]);

		const done = value(await api.markDone(built.id, 1));
		expect(names(done.steps)[0]).toBe("DevOps:done");

		// Docker is a goal skill: a 409 the page reads, then a confirmed skip.
		const refused = await api.skipStep(built.id, 2, false);
		expect(refused).toMatchObject({ ok: false, status: 409 });
		const conflict = refused.ok
			? undefined
			: conflictSchema.parse(refused.body);
		expect(conflict?.kind).toBe("needs-confirmation");
		const skipped = value(await api.skipStep(built.id, 2, true));
		expect(names(skipped.steps)[1]).toBe("Docker:skipped");

		const gap = value(await api.addGapSkill(profile.id, 233, 2));
		expect(gap.map((item) => item.skillName)).toContain("Git");
		const replanned = value(await api.replan(profile.id));
		expect(replanned.diff).toMatchObject({
			added: [{ skillName: "Git" }],
			removed: [],
			keptDone: [{ skillName: "DevOps" }],
		});
		expect(replanned.version).toBe(2);

		const smaller = value(await api.removeGapSkill(profile.id, 88));
		expect(smaller.map((item) => item.skillName)).not.toContain("Kubernetes");
	});

	it("gives the server's reason when a gap skill is already met", async () => {
		const profile = value(
			await api.createProfile({
				name: "Sam",
				yearsOfExperience: 2,
				weeklyHours: 10,
				skills: [{ skillId: 204, level: 2 }],
				goal: { kind: "stack", skillIds: [13] },
			}),
		);

		expect(await api.addGapSkill(profile.id, 204, 1)).toMatchObject({
			ok: false,
			status: 400,
			message: "you already have Linux at level 2, which meets target level 1",
		});
	});

	it("reads the catalog and the AI status", async () => {
		expect(value(await api.status())).toBe("off");
		expect(value(await api.catalog()).skills).toContainEqual({
			id: 13,
			name: "Docker",
		});
	});
});
