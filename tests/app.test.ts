import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { openDatabase } from "../src/db/client.js";
import { createFakeClient } from "../src/llm/fake-client.js";
import { loadDataset } from "../src/load-data.js";

const app = buildApp({
	db: openDatabase(":memory:"),
	dataset: loadDataset(),
	llm: createFakeClient({ error: { kind: "disabled" } }),
});

afterAll(() => app.close());

describe("GET /health", () => {
	it("returns status ok", async () => {
		const res = await app.inject({ method: "GET", url: "/health" });

		expect(res.statusCode).toBe(200);
		expect(res.json()).toEqual({ status: "ok" });
	});
});

describe("requests the app cannot handle", () => {
	it("returns 404 for a route that does not exist", async () => {
		const res = await app.inject({ method: "GET", url: "/nope" });

		expect(res.statusCode).toBe(404);
		expect(res.json()).toMatchObject({ error: "Not Found" });
	});

	it("returns 404 for a method the route does not have", async () => {
		const res = await app.inject({
			method: "DELETE",
			url: "/profiles/0b6a3f1e-8c1d-4a52-9f3e-2b7c9d4e5f60",
		});

		expect(res.statusCode).toBe(404);
	});

	it("returns 400 for a body that is not valid JSON", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/profiles",
			headers: { "content-type": "application/json" },
			payload: "{ not json",
		});

		expect(res.statusCode).toBe(400);
		expect(res.json()).toMatchObject({
			code: "FST_ERR_CTP_INVALID_JSON_BODY",
		});
	});

	it("returns 400 for a body that is not JSON at all", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/profiles",
			headers: { "content-type": "text/plain" },
			payload: "Sam, 3 years",
		});

		expect(res.statusCode).toBe(400);
	});
});
