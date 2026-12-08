import { pino } from "pino";
import { buildApp } from "./app.js";
import { aiStatus, type Config, loadConfig, logLlmConfig } from "./config.js";
import { type Db, openDatabase } from "./db/client.js";
import type { Dataset } from "./domain/data.js";
import { createLlmClient } from "./llm/create-client.js";
import { createResilientClient } from "./llm/resilient-client.js";
import { loadDataset } from "./load-data.js";

let config: Config;
let dataset: Dataset;
let db: Db;
try {
	config = loadConfig(process.env);
	dataset = loadDataset();
	db = openDatabase(config.server.dbFile);
} catch (err) {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
}

// One logger for Fastify and the LLM client, and one LLM client for the
// whole app, so every feature shares its circuit breaker (D17).
const log = pino();
const llm = createResilientClient(createLlmClient(config.llm), {
	log,
	maxCallsPerHour: config.llm.maxCallsPerHour,
});
const app = buildApp(
	{ db, dataset, llm, aiStatus: aiStatus(config.llm) },
	{ loggerInstance: log },
);
logLlmConfig(app.log, config.llm);
app.log.info(
	{
		skills: dataset.skills.length,
		roles: dataset.roles.length,
		prereqs: dataset.prereqs.length,
		dbFile: config.server.dbFile,
	},
	"Data files loaded and database ready",
);

// While the app closes, each answer still to send closes its connection,
// so a keep-alive connection, as a browser keeps, does not hold the close up.
let closing = false;
app.addHook("preClose", (done) => {
	closing = true;
	done();
});
app.addHook("onSend", (_request, reply, payload, done) => {
	if (closing) reply.header("connection", "close");
	done(null, payload);
});

/**
 * Ctrl+C or a stop from the system: the app finishes the requests it has
 * and stops, then the database closes. A second signal stops at once.
 */
async function shutDown(signal: NodeJS.Signals): Promise<void> {
	app.log.info({ signal }, "Closing: finishing open requests");
	try {
		await app.close();
		db.$client.close();
		app.log.info("Closed");
		process.exit(0);
	} catch (err) {
		app.log.error(err);
		process.exit(1);
	}
}
for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.once(signal, () => void shutDown(signal));
}

try {
	await app.listen({ port: config.server.port });
} catch (err) {
	app.log.error(err);
	process.exit(1);
}
