import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { afterAll, describe, expect, it } from "vitest";
import { maxChatText } from "../../src/api/schemas.js";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";
import { iconNamed } from "../../src/web/icons.js";
import { gapView } from "../../src/web/path-view.js";
import { profileFormView } from "../../src/web/profile-view.js";
import { offTabNote, tabs } from "../../src/web/tabs.js";

const app = buildApp({
	db: openDatabase(":memory:"),
	dataset: loadDataset(),
	llm: createFakeClient({ error: { kind: "disabled" } }),
});

afterAll(() => app.close());

const page = async () => (await app.inject({ method: "GET", url: "/" })).body;

describe("the page (D32)", () => {
	it("is served at /", async () => {
		const res = await app.inject({ method: "GET", url: "/" });

		expect(res.statusCode).toBe(200);
		expect(res.headers["content-type"]).toMatch(/^text\/html/);
		expect(res.body).toContain('<script type="module" src="/app.js"></script>');
	});

	it("loads classless Pico from the CDN, pinned and checked by its hash", async () => {
		expect(await page()).toMatch(
			/href="https:\/\/cdn\.jsdelivr\.net\/npm\/@picocss\/pico@2\.1\.1\/css\/pico\.classless\.min\.css"\s+integrity="sha384-[A-Za-z0-9+/]{64}"\s+crossorigin="anonymous"/,
		);
	});

	it("has every element app.ts looks for by id", async () => {
		const appCode = readFileSync("src/web/app.ts", "utf8");
		const ids = [...appCode.matchAll(/find\("#([\w-]+)"/g)].map((m) => m[1]);
		const catalog = { skills: [], roles: [] };
		const everything =
			(await page()) +
			profileFormView(catalog, undefined).text +
			gapView([], catalog).text;

		expect(ids.length).toBeGreaterThan(3);
		for (const id of ids) expect(everything).toContain(`id="${id}"`);
	});

	it("has a tab bar with one tab per part, in order, each controlling its panel (D33)", async () => {
		const html = await page();
		const at = (text: string) => html.indexOf(text);

		expect(html).toContain(
			'<div role="tablist" aria-label="Parts of the page">',
		);
		for (const tab of tabs) {
			expect(html).toMatch(
				new RegExp(
					`<button type="button" role="tab" id="tab-${tab}" aria-controls="${tab}"`,
				),
			);
			expect(html).toContain(
				`<section id="${tab}" role="tabpanel" aria-labelledby="tab-${tab}"`,
			);
		}
		const tabOrder = tabs.map((tab) => at(`id="tab-${tab}"`));
		expect(tabOrder).toEqual(tabOrder.toSorted((a, b) => a - b));
		const panelOrder = tabs.map((tab) => at(`<section id="${tab}"`));
		expect(panelOrder).toEqual(panelOrder.toSorted((a, b) => a - b));
	});

	it("shows only the Profile panel at first, with the other tabs off and saying why (D33)", async () => {
		const html = await page();

		expect(html).toMatch(
			/id="tab-profile" aria-controls="profile" aria-selected="true" tabindex="0">Profile</,
		);
		expect(html).toMatch(
			/<section id="profile" role="tabpanel" aria-labelledby="tab-profile">/,
		);
		for (const tab of ["gap", "path", "coach"]) {
			expect(html).toMatch(
				new RegExp(
					`id="tab-${tab}" aria-controls="${tab}" aria-selected="false" tabindex="-1" aria-disabled="true" title="${offTabNote}"`,
				),
			);
			expect(html).toMatch(new RegExp(`<section id="${tab}"[^>]* hidden>`));
		}
	});

	it("has a body, in the right tab's panel, for each part app.ts fills in", async () => {
		const appCode = readFileSync("src/web/app.ts", "utf8");
		const parts = [...appCode.matchAll(/renderPart\("([\w-]+)"/g)].map(
			(m) => m[1],
		);
		const html = await page();
		const panel = (tab: string) =>
			html.slice(
				html.indexOf(`<section id="${tab}"`),
				html.indexOf("</section>", html.indexOf(`<section id="${tab}"`)),
			);

		expect(parts).toEqual(["gap", "path", "diff"]);
		expect(panel("gap")).toContain('<div id="gap-body"></div>');
		expect(panel("path")).toContain('<div id="path-body"></div>');
		expect(panel("path")).toContain('<div id="diff-body"></div>');
	});

	it("puts What changed at the top of the Path tab, hidden until a replan (D33)", async () => {
		const html = await page();
		const path = html.slice(html.indexOf('<section id="path"'));

		expect(path).toMatch(
			/^<section id="path"[^>]*>\s*<article id="diff"[^>]* hidden>/,
		);
		expect(path.indexOf("What changed")).toBeLessThan(
			path.indexOf('id="path-body"'),
		);
	});

	it("has a hidden coach panel with the chat and a message box as long as the server takes", async () => {
		const html = await page();

		expect(html).toMatch(/<section id="coach"[^>]* hidden>/);
		expect(html).toContain('<div id="coach-log" aria-live="polite"></div>');
		expect(html).toMatch(
			new RegExp(
				`<form id="coach-form">\\s*<textarea name="message"[^>]* maxlength="${maxChatText}"`,
			),
		);
	});

	it("styles every class the profile form uses (D34)", async () => {
		const html = await page();
		const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
		const catalog = {
			skills: [{ id: 13, name: "Docker" }],
			roles: [{ id: "devops-engineer", name: "DevOps Engineer" }],
		};
		const saved = {
			id: "0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60",
			name: "Sam",
			yearsOfExperience: 1,
			weeklyHours: 10,
			skills: [{ skillId: 13, level: 2 }],
			goal: { kind: "role" as const, roleId: "devops-engineer" },
			gapChoices: [],
		};
		const views =
			profileFormView(catalog, undefined).text +
			profileFormView(catalog, saved).text;
		const classes = new Set(
			[...views.matchAll(/class="([^"]+)"/g)].flatMap((m) =>
				(m[1] ?? "").split(" "),
			),
		);

		expect([...classes].sort()).toEqual([
			"about-actions",
			"about-row",
			"card",
			"checklist",
			"choices",
			"icon",
			"quiet",
			"skill-head",
			"skill-row",
		]);
		// A rule for the class itself, not only for what is inside it.
		for (const name of classes) {
			expect(style).toMatch(new RegExp(`\\.${name}\\s*[,{]`));
		}
	});

	it("has a Clear chat icon by Send, hidden until there is a chat, and a chat box that scrolls (D36, D41)", async () => {
		const html = await page();
		const form = html.slice(
			html.indexOf('<form id="coach-form">'),
			html.indexOf("</form>", html.indexOf('<form id="coach-form">')),
		);

		expect(form).toMatch(
			/<div class="send-row">\s*<button type="submit">Send<\/button>\s*<button type="button" class="icon" data-action="clear-chat" data-icon="trash" aria-label="Clear chat" data-tooltip="Clear chat" hidden><\/button>\s*<small>Ctrl\+Enter sends too\.<\/small>\s*<\/div>/,
		);
		expect(html).toMatch(
			/\.send-row \{ display: flex;[^}]*align-items: center;/,
		);
		expect(html).toMatch(/#coach-log \{[^}]*max-height:[^}]*overflow-y: auto;/);
	});

	it("has an AI calls icon beside the badge and a popup for it (D39, D41)", async () => {
		const html = await page();

		expect(html).toMatch(
			/<p id="ai-badge" role="status">Checking AI…<\/p>\s*<button type="button" class="icon" data-action="open-ai-calls" data-icon="list" aria-label="AI calls" data-tooltip="AI calls" data-placement="right"><\/button>\s*<\/header>/,
		);
		expect(html).toMatch(
			/<dialog id="ai-calls-dialog" aria-labelledby="ai-calls-title">\s*<article id="ai-calls-body"><\/article>\s*<\/dialog>/,
		);
	});

	it("puts the popups' Close icon at the right of their title (D37, D39, D41)", async () => {
		const html = await page();
		const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));

		expect(style).toContain(
			"dialog > article > header { display: flex; gap: 0.5rem; align-items: center; justify-content: space-between; }",
		);
		// Only as wide as the icon: after Pico, this wins over its button[type=submit] width.
		expect(style).toMatch(/\n\t\tbutton\.icon \{[^}]*\swidth: auto;/);
		expect(html.indexOf("pico.classless.min.css")).toBeLessThan(
			html.indexOf("<style>"),
		);
	});

	it("keeps a step's status dropdown and Skip on one line in the path table (D41)", async () => {
		const html = await page();
		const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));

		expect(style).toContain("td .controls { flex-wrap: nowrap; }");
		// After the rule that lets the Next step card's controls wrap.
		expect(style.indexOf("td .controls {")).toBeGreaterThan(
			style.indexOf(".controls { display: flex; flex-wrap: wrap;"),
		);
	});

	it("names only icons we have in its data-icon buttons, each with words for its tooltip and screen readers (D41)", async () => {
		const html = await page();
		const marked = html.match(/<button [^>]*data-icon="[^"]*"[^>]*>/g) ?? [];

		expect(marked).toHaveLength(2);
		for (const button of marked) {
			const name = button.match(/data-icon="([^"]*)"/)?.[1];
			const label = button.match(/aria-label="([^"]+)"/)?.[1];
			expect(iconNamed(name)).toBe(name);
			expect(label).toBeDefined();
			expect(button).toContain(`data-tooltip="${label}"`);
			expect(button).toContain('class="icon"');
		}
	});

	it("keeps the AI badge above the tabs, so every tab shows it", async () => {
		const html = await page();

		expect(html.indexOf('id="ai-badge"')).toBeLessThan(
			html.indexOf('<div role="tablist"'),
		);
		expect(html.indexOf('<div role="tablist"')).toBeLessThan(
			html.indexOf('<section id="profile"'),
		);
	});
});

describe("the page's bundle (D32)", () => {
	it("builds from src/web/app.ts for the browser, with no server code in it", async () => {
		const result = await build({
			entryPoints: ["src/web/app.ts"],
			bundle: true,
			write: false,
			format: "esm",
			target: "es2022",
			platform: "browser",
			metafile: true,
			logLevel: "silent",
		});
		const inputs = Object.keys(result.metafile.inputs);
		const ours = inputs.filter((file) => !file.startsWith("node_modules/"));
		const packages = inputs.filter((file) => file.startsWith("node_modules/"));

		expect(result.errors).toEqual([]);
		expect(ours).toContain("src/web/app.ts");
		// Pure code only: the page, the API's schemas and the domain rules.
		for (const file of ours) {
			expect(file).toMatch(/^src\/(web|api|domain)\//);
		}
		// Zod is the only package; no database, Fastify or AI SDK.
		for (const file of packages) {
			expect(file).toMatch(/^node_modules\/\.pnpm\/zod@/);
		}
	});
});
