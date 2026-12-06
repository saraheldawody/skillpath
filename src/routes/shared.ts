import { z } from "zod";

// Stored ids are lower case; a UUID typed in upper case is the same id.
export const profileId = z.uuid().toLowerCase();

export const profileParams = z.strictObject({ id: profileId });

export const notFoundSchema = z.strictObject({
	statusCode: z.literal(404),
	error: z.literal("Not Found"),
	message: z.string(),
});

export function notFound(id: string) {
	return {
		statusCode: 404,
		error: "Not Found",
		message: `profile ${id} does not exist`,
	} as const;
}

/**
 * A 400 for a body that is valid on its own but not for this profile.
 * Fastify sends it in the same shape as its own validation errors.
 */
export function badRequest(message: string): Error & { statusCode: 400 } {
	return Object.assign(new Error(message), { statusCode: 400 as const });
}

/**
 * A 500 with a clear message, for problems in the data files that the user
 * cannot fix. Fastify logs it as an error and sends the message.
 */
export function serverError(message: string): Error & { statusCode: 500 } {
	return Object.assign(new Error(message), { statusCode: 500 as const });
}
