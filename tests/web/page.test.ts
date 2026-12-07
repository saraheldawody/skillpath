import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { afterAll, describe, expect, it } from "vitest";
import { maxChatText } from "../../src/api/schemas.js";
import { buildApp } from "../../src/app.js";
import { openDatabase } from "../../src/db/client.js";
import { createFakeClient } from "../../src/llm/fake-client.js";
import { loadDataset } from "../../src/load-data.js";
import { gapView } from "../../src/web/path-view.js";
import { profileFormView } from "../../src/web/profile-view.js";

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

	it("has a hidden section, with a body, for each part app.ts fills in", async () => {
		const appCode = readFileSync("src/web/app.ts", "utf8");
		const parts = [...appCode.matchAll(/renderSection\("([\w-]+)"/g)].map(
			(m) => m[1],
		);
		const html = await page();

		expect(parts).toEqual(["gap", "path", "diff"]);
		for (const part of parts) {
			expect(html).toMatch(new RegExp(`<section id="${part}"[^>]* hidden>`));
			expect(html).toContain(`<div id="${part}-body"></div>`);
		}
	});

	it("has a hidden coach section with the chat and a message box as long as the server takes", async () => {
		const html = await page();

		expect(html).toMatch(/<section id="coach"[^>]* hidden>/);
		expect(html).toContain('<div id="coach-log" aria-live="polite"></div>');
		expect(html).toMatch(
			new RegExp(
				`<form id="coach-form">\\s*<textarea name="message"[^>]* maxlength="${maxChatText}"`,
			),
		);
	});

	it("puts the parts in the order the step asks for", async () => {
		const html = await page();
		const at = (id: string) => html.indexOf(`id="${id}"`);

		expect(at("ai-badge")).toBeLessThan(at("profile-body"));
		expect(at("profile-body")).toBeLessThan(at("gap"));
		expect(at("gap")).toBeLessThan(at("path"));
		expect(at("path")).toBeLessThan(at("diff"));
		expect(at("diff")).toBeLessThan(at("coach"));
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
