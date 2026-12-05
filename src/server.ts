import { buildApp } from "./app.js";
import type { Dataset } from "./domain/data.js";
import { loadDataset } from "./load-data.js";

const port = Number(process.env.PORT) || 3000;

let dataset: Dataset;
try {
	dataset = loadDataset();
} catch (err) {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
}

const app = buildApp({ logger: true });
app.log.info(
	{
		skills: dataset.skills.length,
		roles: dataset.roles.length,
		prereqs: dataset.prereqs.length,
	},
	"Data files loaded",
);

try {
	await app.listen({ port });
} catch (err) {
	app.log.error(err);
	process.exit(1);
}
