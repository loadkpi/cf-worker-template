import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: "./wrangler.jsonc" },
			// No remote bindings: tests never touch the network or cloud auth.
			remoteBindings: false,
			miniflare: {
				// Made-up secret for tests only. Real values live in .dev.vars (gitignored).
				bindings: { WEBHOOK_SECRET: "test-only-made-up-secret" },
			},
		}),
	],
});
