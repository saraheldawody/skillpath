import { describe, expect, it } from "vitest";
import {
	chosenTab,
	isTabOn,
	offTabNote,
	tabForKey,
	tabFromHash,
	tabStates,
	tabs,
} from "../../src/web/tabs.js";

describe("tabs (D33)", () => {
	it("are Profile, Gap, Path and Coach, in that order", () => {
		expect(tabs).toEqual(["profile", "gap", "path", "coach"]);
		expect(offTabNote).toBe("Create your profile first");
	});

	it("are all on once there is a profile; before that only Profile", () => {
		expect(tabs.map((tab) => isTabOn(tab, true))).toEqual([
			true,
			true,
			true,
			true,
		]);
		expect(tabs.map((tab) => isTabOn(tab, false))).toEqual([
			true,
			false,
			false,
			false,
		]);
	});

	it("show the wanted tab if it is on, else Profile", () => {
		expect(chosenTab("path", true)).toBe("path");
		expect(chosenTab("path", false)).toBe("profile");
		expect(chosenTab("profile", false)).toBe("profile");
	});
});

describe("tabFromHash (D33)", () => {
	it("opens the tab the address names", () => {
		expect(tabFromHash("#coach", true)).toBe("coach");
		expect(tabFromHash("gap", true)).toBe("gap");
	});

	it("opens Profile for no hash, another hash, or a tab that is off", () => {
		expect(tabFromHash("", true)).toBe("profile");
		expect(tabFromHash("#skill-rows", true)).toBe("profile");
		expect(tabFromHash("#Path", true)).toBe("profile");
		expect(tabFromHash("#path", false)).toBe("profile");
	});
});

describe("tabForKey (D33)", () => {
	it("moves right and left, round the ends", () => {
		expect(tabForKey("gap", "ArrowRight", true)).toBe("path");
		expect(tabForKey("coach", "ArrowRight", true)).toBe("profile");
		expect(tabForKey("gap", "ArrowLeft", true)).toBe("profile");
		expect(tabForKey("profile", "ArrowLeft", true)).toBe("coach");
	});

	it("jumps to the first and last tab with Home and End", () => {
		expect(tabForKey("path", "Home", true)).toBe("profile");
		expect(tabForKey("gap", "End", true)).toBe("coach");
	});

	it("skips tabs that are off", () => {
		for (const key of ["ArrowRight", "ArrowLeft", "Home", "End"]) {
			expect(tabForKey("profile", key, false)).toBe("profile");
		}
	});

	it("ignores other keys", () => {
		for (const key of ["Enter", " ", "ArrowDown", "a"]) {
			expect(tabForKey("gap", key, true)).toBeUndefined();
		}
	});
});

describe("tabStates (D33)", () => {
	it("marks the chosen tab, and which tabs are on", () => {
		expect(tabStates("path", true)).toEqual([
			{ tab: "profile", selected: false, on: true },
			{ tab: "gap", selected: false, on: true },
			{ tab: "path", selected: true, on: true },
			{ tab: "coach", selected: false, on: true },
		]);
	});

	it("chooses Profile when the chosen tab is off", () => {
		expect(tabStates("coach", false)).toEqual([
			{ tab: "profile", selected: true, on: true },
			{ tab: "gap", selected: false, on: false },
			{ tab: "path", selected: false, on: false },
			{ tab: "coach", selected: false, on: false },
		]);
	});
});
