// The page's tabs (D33): which tabs can be opened, which one is chosen, and
// where the arrow keys go. Pure: app.ts sets the attributes in the browser.

/** The tabs in their order on the page. Each names its panel's id and its hash. */
export const tabs = ["profile", "gap", "path", "coach"] as const;

export type Tab = (typeof tabs)[number];

/** Why a tab cannot be opened yet; shown on it and when it is clicked. */
export const offTabNote = "Create your profile first";

const isTab = (value: string): value is Tab =>
	(tabs as readonly string[]).includes(value);

/** Profile can always be opened; the other tabs once there is a profile. */
export const isTabOn = (tab: Tab, hasProfile: boolean): boolean =>
	tab === "profile" || hasProfile;

/** The tab to show: the wanted one if it can be opened, else Profile. */
export const chosenTab = (wanted: Tab, hasProfile: boolean): Tab =>
	isTabOn(wanted, hasProfile) ? wanted : "profile";

/** The tab an address's hash names, such as "#path"; Profile for any other hash. */
export function tabFromHash(hash: string, hasProfile: boolean): Tab {
	const name = hash.replace(/^#/, "");
	return isTab(name) ? chosenTab(name, hasProfile) : "profile";
}

/**
 * Where a key moves from the current tab, as in the ARIA tabs pattern: Right
 * and Left to the next and previous tab, round the ends, Home and End to the
 * first and last. Tabs that are off are skipped. Undefined for other keys.
 */
export function tabForKey(
	current: Tab,
	key: string,
	hasProfile: boolean,
): Tab | undefined {
	const on = tabs.filter((tab) => isTabOn(tab, hasProfile));
	const at = on.indexOf(current);
	const step = (by: number) => on[(at + by + on.length) % on.length];
	switch (key) {
		case "ArrowRight":
			return step(1);
		case "ArrowLeft":
			return step(-1);
		case "Home":
			return on[0];
		case "End":
			return on.at(-1);
		default:
			return undefined;
	}
}

/** How each tab looks: chosen or not, and on or off. */
export type TabState = {
	readonly tab: Tab;
	readonly selected: boolean;
	readonly on: boolean;
};

export function tabStates(chosen: Tab, hasProfile: boolean): TabState[] {
	const shown = chosenTab(chosen, hasProfile);
	return tabs.map((tab) => ({
		tab,
		selected: tab === shown,
		on: isTabOn(tab, hasProfile),
	}));
}
