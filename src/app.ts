import Fastify, { type FastifyServerOptions } from "fastify";
import {
	serializerCompiler,
	validatorCompiler,
	type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";

export function buildApp(opts: FastifyServerOptions = {}) {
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

	return app;
}
