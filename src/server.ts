import { buildApp } from "./app.js";

const port = Number(process.env.PORT) || 3000;

const app = buildApp({ logger: true });

try {
	await app.listen({ port });
} catch (err) {
	app.log.error(err);
	process.exit(1);
}
