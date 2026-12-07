import Fastify, { type FastifyServerOptions } from "fastify";
import {
	serializerCompiler,
	validatorCompiler,
	type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db } from "./db/client.js";
import type { Dataset } from "./domain/data.js";
import type { LlmClient } from "./llm/client.js";
import { agentRoutes } from "./routes/agent.js";
import { gapRoutes } from "./routes/gap.js";
import { goalRoutes } from "./routes/goals.js";
import { pathRoutes } from "./routes/path.js";
import { profileRoutes } from "./routes/profiles.js";
import { progressRoutes } from "./routes/progress.js";

/** What the routes need. The caller opens the database, loads the data files and picks the LLM client. */
export type AppDeps = { db: Db; dataset: Dataset; llm: LlmClient };

export function buildApp(deps: AppDeps, opts: FastifyServerOptions = {}) {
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

	app.register(profileRoutes, deps);
	app.register(gapRoutes, deps);
	app.register(pathRoutes, deps);
	app.register(progressRoutes, deps);
	app.register(goalRoutes, deps);
	app.register(agentRoutes, deps);

	return app;
}
