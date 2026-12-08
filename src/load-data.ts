import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataError, type Dataset, parseDataset } from "./domain/data.js";

/** The repo's data/ folder; the same relative path works from src/ and dist/. */
export const defaultDataDir = fileURLToPath(
	new URL("../data/", import.meta.url),
);

/**
 * Reads the five data files from disk and validates them. Call it once at
 * startup. Throws a DataError naming every file and problem it finds.
 */
export function loadDataset(dataDir: string = defaultDataDir): Dataset {
	const problems: string[] = [];
	const read = (file: string): unknown => {
		let text: string;
		try {
			text = readFileSync(join(dataDir, file), "utf8");
		} catch (err) {
			problems.push(`Could not read ${file}: ${errorMessage(err)}`);
			return undefined;
		}
		try {
			const value: unknown = JSON.parse(text);
			return value;
		} catch (err) {
			problems.push(`${file} is not valid JSON: ${errorMessage(err)}`);
			return undefined;
		}
	};

	const raw = {
		skills: read("skills.json"),
		roles: read("roles.json"),
		prereqs: read("prereqs.json"),
		estimates: read("estimates.json"),
		tasks: read("tasks.json"),
	};
	if (problems.length > 0) {
		throw new DataError(problems);
	}
	return parseDataset(raw);
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
