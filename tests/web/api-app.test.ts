import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { conflictSchema, maxChatText } from "../../src/api/schemas.js";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import type { NewProfile } from "../../src/domain/profile.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";
import { createApi, type FetchLike } from "../../src/web/api.js";
import { confirmSkipMessage } from "../../src/web/coach-view.js";
import { skipsFromFields } from "../../src/web/profile-form.js";

// The page's API client against the real routes, through inject: the URLs,
// methods and bodies it sends are the ones the server takes, and every
// answer passes the client's schemas (D32).

const dataset = loadDataset();
const apps: ReturnType<typeof buildApp>[] = [];

afterAll(() => Promise.all(apps.map((app) => app.close())));

const method = z.enum(["GET", "POST", "PUT", "DELETE"]);

/** The page's client on an app whose model gives these replies, in order. */
function clientFor(...replies: Parameters<typeof createFakeClient>) {
	const app = buildApp({
		db: openDatabase(":memory:"),
		dataset,
		llm: createFakeClient(...replies),
	});
	apps.push(app);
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
	return createApi(viaInject);
}

const api = clientFor({ error: { kind: "disabled" } });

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

		const started = value(await api.setStepStatus(built.id, 1, "in-progress"));
		expect(names(started.steps)[0]).toBe("DevOps:in-progress");
		const done = value(await api.setStepStatus(built.id, 1, "done"));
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

	it("changes name, years and hours, and the replan plans with the new hours (D35)", async () => {
		const profile = value(
			await api.createProfile({
				name: "Sam",
				yearsOfExperience: 2,
				weeklyHours: 10,
				skills: [],
				goal: { kind: "stack", skillIds: [13, 88] },
			}),
		);
		const built = value(await api.buildPath(profile.id));

		const changed = value(
			await api.saveAbout(profile.id, {
				name: "Sam B",
				yearsOfExperience: 3,
				weeklyHours: 5,
			}),
		);
		const replanned = value(await api.replan(profile.id));

		expect(changed).toEqual({
			...profile,
			name: "Sam B",
			yearsOfExperience: 3,
			weeklyHours: 5,
		});
		expect(built.weeklyHours).toBe(10);
		expect(replanned.weeklyHours).toBe(5);
		expect(replanned.weeks).toBe(Math.ceil(replanned.totalHours / 5));
		expect(replanned.diff).toMatchObject({ added: [], removed: [] });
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

	it("reads a step's tasks, checks them, and gets a locked task's reason (D37)", async () => {
		const profile = value(
			await api.createProfile({
				name: "Sam",
				yearsOfExperience: 2,
				weeklyHours: 10,
				skills: [],
				goal: { kind: "stack", skillIds: [13] },
			}),
		);
		const path = value(await api.buildPath(profile.id));
		const docker = path.steps.find((s) => s.skillName === "Docker");
		if (docker === undefined) throw new Error("no Docker step");

		const list = value(await api.stepTasks(profile.id, docker.position));
		expect(list.tasks.map((t) => t.status)).toEqual([
			"available",
			"available",
			"locked",
			"locked",
		]);
		const checked = value(
			await api.setTask(profile.id, "docker-write-dockerfile", true),
		);
		expect(checked.summary).toMatchObject({ done: 1, percent: 25 });
		expect(
			await api.setTask(profile.id, "docker-compose-app-and-db", true),
		).toMatchObject({
			ok: false,
			status: 409,
			message:
				"This task needs Docker level 2, and you are at level 1. Finish the tasks before it first.",
		});
		const again = value(await api.getPath(profile.id));
		expect(again.steps.find((s) => s.skillName === "Docker")?.tasks).toEqual(
			checked.summary,
		);
	});

	it("gets today's standup task from the next step (D38)", async () => {
		const profile = value(
			await api.createProfile({
				name: "Sam",
				yearsOfExperience: 2,
				weeklyHours: 10,
				skills: [],
				goal: { kind: "stack", skillIds: [13] },
			}),
		);
		value(await api.buildPath(profile.id));

		expect(value(await api.standup(profile.id))).toMatchObject({
			position: 1,
			skillName: "Docker",
			minutes: 20,
			partOf: { id: "docker-run-official-image" },
			meta: { source: "fallback" },
		});
	});

	it("reads the AI call log of its own app (D39)", async () => {
		const client = clientFor({ error: { kind: "disabled" } });
		const profile = value(
			await client.createProfile({
				name: "Sam",
				yearsOfExperience: 2,
				weeklyHours: 10,
				skills: [],
				goal: { kind: "stack", skillIds: [13] },
			}),
		);
		value(await client.buildPath(profile.id));
		value(await client.standup(profile.id));

		expect(value(await client.aiCalls()).calls).toEqual([
			expect.objectContaining({
				feature: "standup",
				outcome: "fallback",
				reason: "disabled",
			}),
		]);
	});

	it("reads the catalog and the AI status", async () => {
		expect(value(await api.status())).toBe("off");
		expect(value(await api.catalog()).skills).toContainEqual({
			id: 13,
			name: "Docker",
		});
	});
});

describe("the page's coach chat against the app (D32, D36)", () => {
	const newProfile: NewProfile = {
		name: "Sam",
		yearsOfExperience: 2,
		weeklyHours: 10,
		skills: [],
		goal: { kind: "stack", skillIds: [13, 88] },
	};

	it("asks to confirm a goal skip, then skips it with the button's message", async () => {
		// Two answers from the coach; a profile with no skills gets no AI tips.
		const coach = clientFor(
			{
				agent: {
					calls: [{ tool: "skipStep", input: { skillId: 13 } }],
					reply: "Docker is in your goal: press the button if you are sure.",
				},
			},
			{
				agent: {
					calls: [{ tool: "skipStep", input: { skillId: 13 } }],
					reply: "Docker is skipped.",
				},
			},
		);
		const profile = value(await coach.createProfile(newProfile));
		value(await coach.buildPath(profile.id));

		const asked = value(
			await coach.talk(profile.id, { message: "Skip Docker." }),
		);
		const confirmed = value(
			await coach.talk(profile.id, {
				message: confirmSkipMessage(["Docker"]),
				confirmedSkips: [13],
			}),
		);

		expect(asked).toMatchObject({
			changes: [],
			confirmSkips: [{ skillId: 13, skillName: "Docker" }],
			meta: { source: "ai" },
		});
		expect(confirmed).toMatchObject({
			changes: [{ summary: "Skipped Docker" }],
			confirmSkips: [],
		});
		expect(names(value(await coach.getPath(profile.id)).steps)).toContain(
			"Docker:skipped",
		);
	});

	it("skips only the skills checked in the confirm list, and tells the coach which stay", async () => {
		const skipBoth = {
			calls: [
				{ tool: "skipStep", input: { skillId: 13 } },
				{ tool: "skipStep", input: { skillId: 88 } },
			],
		};
		const coach = clientFor(
			{
				agent: { ...skipBoth, reply: "Both are in your goal: confirm below." },
			},
			{ agent: { ...skipBoth, reply: "Docker is skipped; Kubernetes stays." } },
		);
		const profile = value(await coach.createProfile(newProfile));
		value(await coach.buildPath(profile.id));
		const asked = value(
			await coach.talk(profile.id, { message: "Skip Docker and Kubernetes." }),
		);

		// The page's list with Kubernetes unchecked.
		const fields = new FormData();
		fields.append("confirm-skip", "13");
		const picked = skipsFromFields(fields, asked.confirmSkips);
		if (!picked.ok) throw new Error(picked.message);
		const message = confirmSkipMessage(
			picked.value.skip.map((s) => s.skillName),
			picked.value.keep.map((s) => s.skillName),
		);
		const confirmed = value(
			await coach.talk(profile.id, {
				message,
				confirmedSkips: picked.value.skip.map((s) => s.skillId),
			}),
		);

		expect(asked.confirmSkips).toEqual([
			{ skillId: 13, skillName: "Docker" },
			{ skillId: 88, skillName: "Kubernetes" },
		]);
		expect(message).toBe("Yes, skip Docker. Keep Kubernetes.");
		expect(confirmed.changes).toMatchObject([{ summary: "Skipped Docker" }]);
		const steps = names(value(await coach.getPath(profile.id)).steps);
		expect(steps).toContain("Docker:skipped");
		expect(steps).toContain("Kubernetes:todo");
	});

	it("gets the fallback with AI off, for a message as long as the server takes", async () => {
		const profile = value(await api.createProfile(newProfile));
		value(await api.buildPath(profile.id));

		const answer = await api.talk(profile.id, {
			message: "a".repeat(maxChatText),
		});

		expect(answer).toEqual({
			ok: true,
			value: {
				reply: expect.stringContaining("not available"),
				changes: [],
				confirmSkips: [],
				meta: { source: "fallback", note: "AI coach not available right now" },
			},
		});
	});

	it("gets the saved chat back, as a reload would, and clears it (D36)", async () => {
		const coach = clientFor({ agent: { reply: "Docker needs Linux first." } });
		const profile = value(await coach.createProfile(newProfile));
		value(await coach.buildPath(profile.id));
		expect(value(await coach.chat(profile.id))).toEqual({
			turns: [],
			more: false,
		});

		const answer = value(
			await coach.talk(profile.id, { message: "Why Docker first?" }),
		);
		const saved = value(await coach.chat(profile.id));
		const cleared = value(await coach.clearChat(profile.id));

		expect(saved).toEqual({
			turns: [
				{ role: "user", text: "Why Docker first?" },
				{ role: "assistant", answer },
			],
			more: false,
		});
		expect(cleared).toEqual({ turns: [], more: false });
		expect(value(await coach.chat(profile.id)).turns).toEqual([]);
	});
});
