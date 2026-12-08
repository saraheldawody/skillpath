import { describeDataset } from "./domain/data.js";
import { loadDataset } from "./load-data.js";

// pnpm seed: checks the data files in data/ as the server does at start-up,
// and says what they hold. It writes nothing: the server reads these files
// each time it starts, and the database holds only what users create. An
// argument names another data folder to check.

try {
	console.log(describeDataset(loadDataset(process.argv[2])));
} catch (err) {
	console.error(err instanceof Error ? err.message : err);
	process.exit(1);
}
