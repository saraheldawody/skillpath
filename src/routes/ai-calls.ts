import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { aiCallsSchema } from "../api/schemas.js";
import type { CallLog } from "../llm/call-log.js";

export type AiCallRoutesOptions = { callLog: CallLog };

/** The AI call log (D39): the app's last AI calls, newest first. */
export const aiCallRoutes: FastifyPluginAsyncZod<AiCallRoutesOptions> = async (
	app,
	{ callLog },
) => {
	app.get(
		"/ai/calls",
		{ schema: { response: { 200: aiCallsSchema } } },
		async () => ({ calls: [...callLog.list()] }),
	);
};
