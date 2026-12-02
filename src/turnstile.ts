const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
/** The `action` the site renders the widget with; a token from any other widget use is rejected. */
export const TURNSTILE_ACTION = "shorten";

/** Verifies a Turnstile token server-side. Fails closed if the secret is missing or the call fails. */
export async function verifyTurnstile(env: Env, token: unknown, ip: string): Promise<boolean> {
	if (!env.TURNSTILE_SECRET) return false;
	if (typeof token !== "string" || token.length === 0 || token.length > 2048) return false;

	const form = new FormData();
	form.append("secret", env.TURNSTILE_SECRET);
	form.append("response", token);
	if (ip !== "unknown") form.append("remoteip", ip);

	try {
		const res = await fetch(SITEVERIFY_URL, { method: "POST", body: form });
		if (!res.ok) return false;
		const data = await res.json<{ success?: boolean; hostname?: string; action?: string }>();
		return (
			data.success === true &&
			data.hostname === new URL(env.SITE_ORIGIN).hostname &&
			data.action === TURNSTILE_ACTION
		);
	} catch {
		return false;
	}
}
