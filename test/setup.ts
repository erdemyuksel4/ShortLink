import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { vi } from "vitest";

declare global {
	namespace Cloudflare {
		interface Env {
			TEST_MIGRATIONS: D1Migration[];
			TEST_ADMIN_KEY: string;
		}
		// Types `exports.default` from "cloudflare:workers" as the Worker under test.
		interface GlobalProps {
			mainModule: typeof import("../src/index");
		}
	}
}

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

/**
 * Fake Turnstile siteverify. Tokens: "good" passes; "wrong-host" and "wrong-action" pass Turnstile
 * but for another hostname/action; anything else fails.
 */
const realFetch = globalThis.fetch;
vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
	const url = input instanceof Request ? input.url : String(input);
	if (url !== "https://challenges.cloudflare.com/turnstile/v0/siteverify") return realFetch(input, init);
	const form = init?.body as FormData;
	const token = form.get("response");
	const ok = form.get("secret") === env.TURNSTILE_SECRET && token !== "bad";
	return Response.json({
		success: ok && typeof token === "string" && ["good", "wrong-host", "wrong-action"].includes(token),
		hostname: token === "wrong-host" ? "evil.example" : "erdemyuksel4.github.io",
		action: token === "wrong-action" ? "login" : "shorten",
	});
});
