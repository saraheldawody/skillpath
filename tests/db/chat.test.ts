import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentAnswer } from "../../src/api/schemas.js";
import { clearChat, getChat, saveExchange } from "../../src/db/chat.js";
import { type Db, openDatabase } from "../../src/db/client.js";
import { createProfile } from "../../src/db/profiles.js";
import { coachTurns, profiles } from "../../src/db/schema.js";

let db: Db;

beforeEach(() => {
	db = openDatabase(":memory:");
});

const newProfile = () =>
	createProfile(db, {
		name: "Sam",
		yearsOfExperience: 2,
		weeklyHours: 10,
		skills: [],
		goal: { kind: "stack", skillIds: [13] },
	}).id;

const answer = (reply: string): AgentAnswer => ({
	reply,
	changes: [
		{
			tool: "skipStep",
			skillId: 204,
			skillName: "Linux",
			summary: "Skipped Linux",
		},
	],
	confirmSkips: [{ skillId: 13, skillName: "Docker" }],
	meta: { source: "ai" },
});

const fallback: AgentAnswer = {
	reply: "The AI coach is not available right now.",
	changes: [],
	confirmSkips: [],
	meta: { source: "fallback", note: "AI coach not available right now" },
};

describe("saveExchange and getChat (D36)", () => {
	it("saves the message and the whole answer, and reads them back in order", () => {
		const id = newProfile();

		saveExchange(db, id, "I use Linux at work.", answer("Then I skip it."));
		saveExchange(db, id, "Why Docker?", fallback);

		expect(getChat(db, id)).toEqual({
			turns: [
				{ role: "user", text: "I use Linux at work." },
				{ role: "assistant", answer: answer("Then I skip it.") },
				{ role: "user", text: "Why Docker?" },
				{ role: "assistant", answer: fallback },
			],
			more: false,
		});
	});

	it("gives the newest turns, oldest first, and says there are older ones", () => {
		const id = newProfile();
		for (let i = 1; i <= 3; i++) saveExchange(db, id, `m${i}`, answer(`a${i}`));

		const chat = getChat(db, id, 4);

		expect(chat.turns).toEqual([
			{ role: "user", text: "m2" },
			{ role: "assistant", answer: answer("a2") },
			{ role: "user", text: "m3" },
			{ role: "assistant", answer: answer("a3") },
		]);
		expect(chat.more).toBe(true);
		expect(getChat(db, id, 6).more).toBe(false);
	});

	it("gives an empty chat for a profile that has none", () => {
		expect(getChat(db, newProfile())).toEqual({ turns: [], more: false });
	});

	it("keeps each profile's chat apart", () => {
		const sam = newProfile();
		const kim = newProfile();

		saveExchange(db, sam, "Hi from Sam", answer("Hello Sam"));

		expect(getChat(db, kim).turns).toEqual([]);
		expect(getChat(db, sam).turns).toHaveLength(2);
	});

	it("saves neither turn when one cannot be stored", () => {
		const id = newProfile();

		expect(() =>
			saveExchange(db, id, "Hi", { ...answer("x"), reply: "a".repeat(2001) }),
		).toThrow();
		expect(getChat(db, id).turns).toEqual([]);
	});

	it("throws when a saved answer is not a valid answer", () => {
		const id = newProfile();
		db.insert(coachTurns)
			.values({
				profileId: id,
				role: "assistant",
				text: "Hello",
				answer: { changes: "none" },
			})
			.run();

		expect(() => getChat(db, id)).toThrow();
	});
});

describe("clearChat (D36)", () => {
	it("deletes one profile's chat and leaves the others", () => {
		const sam = newProfile();
		const kim = newProfile();
		saveExchange(db, sam, "Hi", answer("Hello"));
		saveExchange(db, kim, "Hi", answer("Hello"));

		clearChat(db, sam);

		expect(getChat(db, sam).turns).toEqual([]);
		expect(getChat(db, kim).turns).toHaveLength(2);
	});
});

describe("the coach_turns table (D36)", () => {
	const insert = (row: Partial<typeof coachTurns.$inferInsert>) => () =>
		db
			.insert(coachTurns)
			.values({ profileId: newProfile(), role: "user", text: "Hi", ...row })
			.run();

	it("takes a user turn without an answer and a coach turn with one", () => {
		expect(insert({})).not.toThrow();
		expect(
			insert({ role: "assistant", answer: { changes: [] } }),
		).not.toThrow();
	});

	it.each<[string, Partial<typeof coachTurns.$inferInsert>]>([
		["a coach turn without an answer", { role: "assistant" }],
		["a user turn with an answer", { answer: { changes: [] } }],
		// @ts-expect-error: the check refuses a role the type does not have.
		["another role", { role: "system" }],
		["an empty text", { text: "" }],
		["a text of 2001 characters", { text: "a".repeat(2001) }],
		[
			"a profile that does not exist",
			{ profileId: "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60" },
		],
	])("refuses %s", (_, row) => {
		expect(insert(row)).toThrow();
	});

	it("deletes a profile's chat with the profile", () => {
		const id = newProfile();
		saveExchange(db, id, "Hi", answer("Hello"));

		db.delete(profiles).where(eq(profiles.id, id)).run();

		expect(db.select().from(coachTurns).all()).toEqual([]);
	});
});
