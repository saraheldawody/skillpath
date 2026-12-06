import { defineConfig } from "vitest/config";

// A default export, because Vitest reads only that (like drizzle.config.ts).
export default defineConfig({
	test: {
		setupFiles: ["tests/no-network.ts"],
	},
});
