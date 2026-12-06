// Tests must never call a real AI. Loaded before every test file
// (vitest.config.ts) and into the server the server tests start: fetch to
// any host but this machine fails at once, before anything is sent.

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
	const url = new URL(input instanceof Request ? input.url : input);
	if (!localHosts.has(url.hostname)) {
		throw new Error(
			`Tests must not reach ${url.host}: use createFakeClient, or pass a fake fetch`,
		);
	}
	return realFetch(input, init);
};
