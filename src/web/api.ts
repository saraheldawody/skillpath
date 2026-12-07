import type { z } from "zod";
import {
	type AiStatus,
	aiStatusSchema,
	type Catalog,
	catalogSchema,
	type GoalUnderstanding,
	goalUnderstandingSchema,
} from "../api/schemas.js";
import {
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
		saveGoal: (id: string, goal: Goal): Promise<ApiResult<Profile>> =>
			call("PUT", `${profileUrl(id)}/goal`, profileSchema, goal),
		/** Skills for a free-text goal (D19); nothing is saved. */
		understandGoal: (text: string): Promise<ApiResult<GoalUnderstanding>> =>
			call("POST", "/goals/understand", goalUnderstandingSchema, { text }),
	};
}

export type Api = ReturnType<typeof createApi>;
