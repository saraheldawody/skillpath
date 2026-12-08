import { describe, expect, it } from "vitest";
import { asSentence, listNames } from "../../src/domain/text.js";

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

describe("asSentence (D42)", () => {
	it("adds a full stop to text without one", () => {
		expect(asSentence("Write a Dockerfile")).toBe("Write a Dockerfile.");
	});

	it("keeps text that already ends a sentence", () => {
		expect(asSentence("Write a Dockerfile.")).toBe("Write a Dockerfile.");
		expect(asSentence("Ready?")).toBe("Ready?");
		expect(asSentence("Done!")).toBe("Done!");
	});

	it("looks only at the last character", () => {
		expect(asSentence("v1.2 ships")).toBe("v1.2 ships.");
	});
});
