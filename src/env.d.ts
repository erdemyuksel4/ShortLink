// Secrets are not in wrangler.jsonc, so `wrangler types` does not generate them.
interface Env {
	TURNSTILE_SECRET?: string;
	ADMIN_KEY_HASH?: string;
}
declare namespace Cloudflare {
	interface Env {
		TURNSTILE_SECRET?: string;
		ADMIN_KEY_HASH?: string;
	}
}
