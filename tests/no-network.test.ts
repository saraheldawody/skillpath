import { createServer } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { loadConfig } from "../src/config.js";
import { createLlmClient } from "../src/llm/create-client.js";

// tests/no-network.ts runs before every test file (vitest.config.ts).

afterEach(() => {
	vi.restoreAllMocks();
});

describe("tests cannot reach the network", () => {
	it.each([
		["a URL string", "https://api.anthropic.com/v1/messages"],
		["a URL", new URL("https://api.anthropic.com/v1/messages")],
		["a Request", new Request("https://api.anthropic.com/v1/messages")],
	])("fetch to an outside host with %s fails at once", async (_, input) => {
		await expect(fetch(input)).rejects.toThrow(
			"Tests must not reach api.anthropic.com",
		);
	});

	it("so a real client given no fake fetch never reaches the AI", async () => {
		const guarded = vi.spyOn(globalThis, "fetch");
		const config = loadConfig({ ANTHROPIC_API_KEY: "test-key-not-real" });

		const result = await createLlmClient(config.llm).generate({
			schema: z.object({ text: z.string() }),
			feature: "test",
			system: "",
			prompt: "",
		});

		expect(result).toEqual({ ok: false, error: { kind: "provider-down" } });
		expect(guarded).toHaveBeenCalledOnce();
		expect(String(guarded.mock.calls[0]?.[0])).toBe(
			"https://api.anthropic.com/v1/messages",
		);
	});

	it("fetch to this machine still works", async () => {
		const server = createServer((_, res) => res.end("ok"));
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();

		try {
			if (address === null || typeof address === "string") {
				throw new Error(`no port: ${address}`);
			}
			const res = await fetch(`http://127.0.0.1:${address.port}/`);
			expect(await res.text()).toBe("ok");
		} finally {
			server.close();
		}
	});
});
