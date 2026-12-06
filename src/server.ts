import { buildApp } from "./app.js";
import { type Config, loadConfig, logLlmConfig } from "./config.js";
import { type Db, openDatabase } from "./db/client.js";
import type { Dataset } from "./domain/data.js";
import { createLlmClient } from "./llm/create-client.js";
import { loadDataset } from "./load-data.js";

// PORT=0 asks the system for any free port.
const port = process.env.PORT ? Number(process.env.PORT) : 3000;
const dbFile = process.env.DB_FILE ?? "./skillpath.db";

let config: Config;
let dataset: Dataset;
let db: Db;
try {
	config = loadConfig(process.env);
	dataset = loadDataset();
	db = openDatabase(dbFile);
} catch (err) {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
}

const app = buildApp(
	{ db, dataset, llm: createLlmClient(config.llm) },
	{ logger: true },
);
logLlmConfig(app.log, config.llm);
app.log.info(
	{
		skills: dataset.skills.length,
		roles: dataset.roles.length,
		prereqs: dataset.prereqs.length,
		dbFile,
	},
	"Data files loaded and database ready",
);

try {
	await app.listen({ port });
} catch (err) {
	app.log.error(err);
	process.exit(1);
}
