import type { z } from "zod";
import {
	type AgentAnswer,
	type AgentMessage,
	type AiCalls,
	type AiStatus,
	agentAnswerSchema,
	aiCallsSchema,
	aiStatusSchema,
	type Catalog,
	type CoachChat,
	catalogSchema,
	coachChatSchema,
	type GapItem,
	type GoalUnderstanding,
	gapSchema,
	goalUnderstandingSchema,
	type MarkedPath,
	markedPathSchema,
	type NamedPath,
	pathResponseSchema,
	type ReplannedPath,
	replannedPathSchema,
	type Standup,
	type StepTasks,
	standupSchema,
	stepTasksSchema,
} from "../api/schemas.js";
import type { SettableStatus } from "../domain/path.js";
import {
	type About,
	type Goal,
	type NewProfile,
	type Profile,
	type ProfileSkill,
	profileSchema,
} from "../domain/profile.js";

// The page's calls to the server (D32). Every answer is parsed with the same
// schema the route answers with, so the page never works on a shape it did
// not expect.

/** What the page needs from fetch; window.fetch fits, and so does a fake in tests. */
export type FetchLike = (
	url: string,
	init: {
		method: string;
		headers?: Record<string, string>;
		body?: string;
	},
) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;

export type ApiResult<T> =
	| { readonly ok: true; readonly value: T }
	| {
			readonly ok: false;
			/** The HTTP status, or 0 when the server could not be reached. */
			readonly status: number;
			/** A sentence for the page. */
			readonly message: string;
			/** The error answer as sent, for a page that reads more than the message. */
			readonly body?: unknown;
	  };

/** The message of an error answer, which Fastify sends as { message }. */
function errorMessage(body: unknown, status: number): string {
	if (
		typeof body === "object" &&
		body !== null &&
		"message" in body &&
		typeof body.message === "string"
	) {
		return body.message;
	}
	return `the server answered with status ${status}`;
}

export function createApi(fetchFn: FetchLike) {
	async function call<T>(
		method: string,
		url: string,
		schema: z.ZodType<T>,
		body?: unknown,
	): Promise<ApiResult<T>> {
		let res: Awaited<ReturnType<FetchLike>>;
		try {
			res = await fetchFn(
				url,
				body === undefined
					? { method }
					: {
							method,
							headers: { "content-type": "application/json" },
							body: JSON.stringify(body),
						},
			);
		} catch {
			return {
				ok: false,
				status: 0,
				message: "the server could not be reached",
			};
		}
		const json: unknown = await res.json().catch(() => undefined);
		if (!res.ok) {
			return {
				ok: false,
				status: res.status,
				message: errorMessage(json, res.status),
				body: json,
			};
		}
		const parsed = schema.safeParse(json);
		return parsed.success
			? { ok: true, value: parsed.data }
			: {
					ok: false,
					status: res.status,
					message: "the server's answer was not what the page expected",
				};
	}

	const profileUrl = (id: string) => `/profiles/${encodeURIComponent(id)}`;
	const stepUrl = (pathId: string, position: number) =>
		`/paths/${encodeURIComponent(pathId)}/steps/${position}`;
	const items = async (
		result: Promise<ApiResult<{ items: GapItem[] }>>,
	): Promise<ApiResult<GapItem[]>> => {
		const answer = await result;
		return answer.ok ? { ok: true, value: answer.value.items } : answer;
	};

	return {
		/** Whether AI is on, for the badge's first state. */
		async status(): Promise<ApiResult<AiStatus>> {
			const result = await call("GET", "/status", aiStatusSchema);
			return result.ok ? { ok: true, value: result.value.ai } : result;
		},
		catalog: (): Promise<ApiResult<Catalog>> =>
			call("GET", "/catalog", catalogSchema),
		getProfile: (id: string): Promise<ApiResult<Profile>> =>
			call("GET", profileUrl(id), profileSchema),
		createProfile: (profile: NewProfile): Promise<ApiResult<Profile>> =>
			call("POST", "/profiles", profileSchema, profile),
		saveSkills: (
			id: string,
			skills: readonly ProfileSkill[],
		): Promise<ApiResult<Profile>> =>
			call("PUT", `${profileUrl(id)}/skills`, profileSchema, skills),
		/** Name, years and hours (D35); the path keeps its hours until a replan. */
		saveAbout: (id: string, about: About): Promise<ApiResult<Profile>> =>
			call("PUT", `${profileUrl(id)}/about`, profileSchema, about),
		saveGoal: (id: string, goal: Goal): Promise<ApiResult<Profile>> =>
			call("PUT", `${profileUrl(id)}/goal`, profileSchema, goal),
		/** Skills for a free-text goal (D19); nothing is saved. */
		understandGoal: (text: string): Promise<ApiResult<GoalUnderstanding>> =>
			call("POST", "/goals/understand", goalUnderstandingSchema, { text }),
		gap: (id: string): Promise<ApiResult<GapItem[]>> =>
			items(call("GET", `${profileUrl(id)}/gap`, gapSchema)),
		addGapSkill: (
			id: string,
			skillId: number,
			targetLevel: number,
		): Promise<ApiResult<GapItem[]>> =>
			items(
				call("POST", `${profileUrl(id)}/gap/skills`, gapSchema, {
					skillId,
					targetLevel,
				}),
			),
		removeGapSkill: (
			id: string,
			skillId: number,
		): Promise<ApiResult<GapItem[]>> =>
			items(
				call("DELETE", `${profileUrl(id)}/gap/skills/${skillId}`, gapSchema),
			),
		/** The newest path; a 404 when the profile has none yet. */
		getPath: (id: string): Promise<ApiResult<NamedPath>> =>
			call("GET", `${profileUrl(id)}/path`, pathResponseSchema),
		/** Builds a first path, every step todo. */
		buildPath: (id: string): Promise<ApiResult<NamedPath>> =>
			call("POST", `${profileUrl(id)}/path`, pathResponseSchema),
		/** Builds the path again, keeping the work done, and says what changed (D26). */
		replan: (id: string): Promise<ApiResult<ReplannedPath>> =>
			call("POST", `${profileUrl(id)}/path/replan`, replannedPathSchema),
		/** Sets a step to todo, in progress or done, from the status dropdown (D40). */
		setStepStatus: (
			pathId: string,
			position: number,
			status: SettableStatus,
		): Promise<ApiResult<MarkedPath>> =>
			call("PUT", `${stepUrl(pathId, position)}/status`, markedPathSchema, {
				status,
			}),
		/** Skips a step; a goal step needs confirm, else a 409 (D28). */
		skipStep: (
			pathId: string,
			position: number,
			confirm: boolean,
		): Promise<ApiResult<MarkedPath>> =>
			call("POST", `${stepUrl(pathId, position)}/skip`, markedPathSchema, {
				confirm,
			}),
		/** A step's tasks and where each stands (D37). */
		stepTasks: (id: string, position: number): Promise<ApiResult<StepTasks>> =>
			call(
				"GET",
				`${profileUrl(id)}/path/steps/${position}/tasks`,
				stepTasksSchema,
			),
		/** Checks or unchecks a task; the answer is its step again, whose status it may change (D37). */
		setTask: (
			id: string,
			taskId: string,
			done: boolean,
		): Promise<ApiResult<StepTasks>> =>
			call(
				"PUT",
				`${profileUrl(id)}/tasks/${encodeURIComponent(taskId)}`,
				stepTasksSchema,
				{ done },
			),
		/** "I have 20 minutes": today's task from the next step; nothing is saved (D38). */
		standup: (id: string): Promise<ApiResult<Standup>> =>
			call("POST", `${profileUrl(id)}/standup`, standupSchema),
		/** The app's last AI calls, newest first (D39). */
		aiCalls: (): Promise<ApiResult<AiCalls>> =>
			call("GET", "/ai/calls", aiCallsSchema),
		/** A message to the coach; it may change the path (D30). The server saves both (D36). */
		talk: (
			id: string,
			message: AgentMessage,
		): Promise<ApiResult<AgentAnswer>> =>
			call("POST", `${profileUrl(id)}/agent`, agentAnswerSchema, message),
		/** The saved chat: the newest turns, oldest first (D36). */
		chat: (id: string): Promise<ApiResult<CoachChat>> =>
			call("GET", `${profileUrl(id)}/agent/messages`, coachChatSchema),
		/** Deletes the saved chat, and gives it back empty (D36). */
		clearChat: (id: string): Promise<ApiResult<CoachChat>> =>
			call("DELETE", `${profileUrl(id)}/agent/messages`, coachChatSchema),
	};
}

export type Api = ReturnType<typeof createApi>;
