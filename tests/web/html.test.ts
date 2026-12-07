import { describe, expect, it } from "vitest";
import { escapeHtml, html, SafeHtml } from "../../src/web/html.js";

describe("escapeHtml", () => {
	it("escapes the characters that start tags, entities and attribute values", () => {
		expect(escapeHtml(`<b class="x">Tom & Jerry's</b>`)).toBe(
			"&lt;b class=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/b&gt;",
		);
	});
});

describe("html (D32)", () => {
	it("escapes text it is given, so a name cannot add tags", () => {
		const name = `<img src=x onerror="alert(1)">`;

		expect(html`<p>${name}</p>`.text).toBe(
			"<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt;</p>",
		);
	});

	it("escapes quotes inside an attribute value", () => {
		const value = `" autofocus onfocus="alert(1)`;

		expect(html`<input value="${value}">`.text).toBe(
			`<input value="&quot; autofocus onfocus=&quot;alert(1)">`,
		);
	});

	it("keeps HTML made by html, and joins lists", () => {
		const items = ["a<", "b"].map((x) => html`<li>${x}</li>`);

		expect(html`<ul>${items}</ul>`.text).toBe(
			"<ul><li>a&lt;</li><li>b</li></ul>",
		);
	});

	it("writes numbers, and nothing for null, undefined or false", () => {
		const on = false;

		expect(
			html`<option value="${3}" ${on && html`selected`}>${null}${undefined}</option>`
				.text,
		).toBe(`<option value="3" ></option>`);
	});

	it("gives a SafeHtml", () => {
		expect(html`x`).toBeInstanceOf(SafeHtml);
	});
});
