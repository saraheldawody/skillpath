import { desc, eq } from "drizzle-orm";
import {
	type AgentAnswer,
	agentAnswerSchema,
	type CoachChat,
	type CoachTurn,
	maxShownTurns,
} from "../api/schemas.js";
import type { Db } from "./client.js";
import { coachTurns } from "./schema.js";

// The coach chat, kept on the server so it owns the history (D36).

/** What a coach turn saves next to its reply. */
const storedAnswerSchema = agentAnswerSchema.omit({ reply: true });

type Row = typeof coachTurns.$inferSelect;

/** A saved turn in the page's shape; throws if a saved answer is not a valid answer. */
function toTurn(row: Row): CoachTurn {
	if (row.role === "user") return { role: "user", text: row.text };
	const rest = storedAnswerSchema.parse(row.answer);
	return { role: "assistant", answer: { reply: row.text, ...rest } };
}

/** The newest turns of a profile's chat, oldest first, and whether there are older ones. */
export function getChat(
	db: Db,
	profileId: string,
	limit: number = maxShownTurns,
): CoachChat {
	const rows = db
		.select()
		.from(coachTurns)
		.where(eq(coachTurns.profileId, profileId))
		.orderBy(desc(coachTurns.id))
		.limit(limit + 1)
		.all();
	return {
		turns: rows.slice(0, limit).reverse().map(toTurn),
		more: rows.length > limit,
	};
}

/** Saves the user's message and the coach's answer together, in one insert. */
export function saveExchange(
	db: Db,
	profileId: string,
	message: string,
	answer: AgentAnswer,
): void {
	const { reply, ...rest } = answer;
	db.insert(coachTurns)
		.values([
			{ profileId, role: "user", text: message },
			{ profileId, role: "assistant", text: reply, answer: rest },
		])
		.run();
}

/** Deletes a profile's whole chat. */
export function clearChat(db: Db, profileId: string): void {
	db.delete(coachTurns).where(eq(coachTurns.profileId, profileId)).run();
}
