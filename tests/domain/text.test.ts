import { describe, expect, it } from "vitest";
import { listNames } from "../../src/domain/text.js";

describe("listNames", () => {
	it.each([
		[[], ""],
		[["Docker"], "Docker"],
		[["Linux", "Docker"], "Linux and Docker"],
		[["Bash", "Linux", "Docker"], "Bash, Linux and Docker"],
	])("joins %o as %o", (names, text) => {
		expect(listNames(names)).toBe(text);
	});
});
