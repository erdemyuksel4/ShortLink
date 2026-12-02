import { createHash } from "node:crypto";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// Test-only admin key; the real one only exists as a hash in the Worker's ADMIN_KEY_HASH secret.
export const TEST_ADMIN_KEY = "test-admin-key-0123456789abcdef";

export default defineConfig({
	plugins: [
		cloudflareTest(async () => ({
			wrangler: { configPath: "./wrangler.jsonc" },
			miniflare: {
				bindings: {
					TEST_MIGRATIONS: await readD1Migrations("./migrations"),
					TEST_ADMIN_KEY,
					ADMIN_KEY_HASH: createHash("sha256").update(TEST_ADMIN_KEY).digest("hex"),
					TURNSTILE_SECRET: "test-turnstile-secret",
				},
			},
		})),
	],
	test: {
		setupFiles: ["./test/setup.ts"],
	},
});
