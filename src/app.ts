import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyServerOptions } from "fastify";
import {
	serializerCompiler,
	validatorCompiler,
	type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";
import type { AiStatus } from "./api/schemas.js";
import type { Db } from "./db/client.js";
import type { Dataset } from "./domain/data.js";
import { createCallLog, recordCalls } from "./llm/call-log.js";
import type { LlmClient } from "./llm/client.js";
import { agentRoutes } from "./routes/agent.js";
import { aiCallRoutes } from "./routes/ai-calls.js";
import { catalogRoutes } from "./routes/catalog.js";
import { gapRoutes } from "./routes/gap.js";
import { goalRoutes } from "./routes/goals.js";
import { pathRoutes } from "./routes/path.js";
import { profileRoutes } from "./routes/profiles.js";
import { progressRoutes } from "./routes/progress.js";
import { standupRoutes } from "./routes/standup.js";
import { taskRoutes } from "./routes/tasks.js";

/**
 * What the routes need. The caller opens the database, loads the data files
 * and picks the LLM client. aiStatus is for the page's badge; without it the
 * badge starts at "off".
 */
export type AppDeps = {
	db: Db;
	dataset: Dataset;
	llm: LlmClient;
	aiStatus?: AiStatus;
};

/** The page (D32): index.html, and app.js once `pnpm build:web` has bundled it. */
export const publicDir = fileURLToPath(new URL("../public/", import.meta.url));

export function buildApp(given: AppDeps, opts: FastifyServerOptions = {}) {
	const app = Fastify(opts).withTypeProvider<ZodTypeProvider>();

	app.setValidatorCompiler(validatorCompiler);
	app.setSerializerCompiler(serializerCompiler);

	app.get(
		"/health",
		{
			schema: {
				response: {
					200: z.object({ status: z.literal("ok") }),
				},
			},
		},
		async () => ({ status: "ok" }) as const,
	);

	// Every AI call, from the routes and the coach alike, goes in the call log
	// (D39): the routes only get the client that records.
	const callLog = createCallLog();
	const deps: AppDeps = { ...given, llm: recordCalls(given.llm, callLog) };
	app.register(profileRoutes, deps);
	app.register(gapRoutes, deps);
	app.register(pathRoutes, deps);
	app.register(progressRoutes, deps);
	app.register(taskRoutes, deps);
	app.register(standupRoutes, deps);
	app.register(goalRoutes, deps);
	app.register(agentRoutes, deps);
	app.register(aiCallRoutes, { callLog });
	app.register(catalogRoutes, {
		dataset: deps.dataset,
		aiStatus: deps.aiStatus ?? "off",
	});
	app.register(fastifyStatic, { root: publicDir });

	return app;
}
