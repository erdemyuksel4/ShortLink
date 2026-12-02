export type UrlCheck = { ok: true; url: string; host: string } | { ok: false; error: string };

const LOCAL_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".onion"];

/**
 * Decides whether a URL may be shortened: http(s) only, no credentials, a public DNS name
 * (no IP literals or local names), not the shortener itself.
 */
export function checkUrl(input: unknown, maxLength: number, selfHost: string): UrlCheck {
	if (typeof input !== "string") return { ok: false, error: "invalid_url" };
	const raw = input.trim();
	if (raw.length === 0) return { ok: false, error: "invalid_url" };
	if (raw.length > maxLength) return { ok: false, error: "url_too_long" };

	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		return { ok: false, error: "invalid_url" };
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: "unsupported_scheme" };
	if (url.username || url.password) return { ok: false, error: "credentials_in_url" };

	const host = url.hostname.toLowerCase().replace(/\.$/, "");
	if (isIpLiteral(host)) return { ok: false, error: "ip_address_not_allowed" };
	if (!host.includes(".") || host === "localhost" || LOCAL_SUFFIXES.some((s) => host.endsWith(s))) {
		return { ok: false, error: "local_address_not_allowed" };
	}
	if (host === selfHost.toLowerCase()) return { ok: false, error: "self_link" };

	const normalized = url.href;
	if (normalized.length > maxLength) return { ok: false, error: "url_too_long" };
	return { ok: true, url: normalized, host };
}

/** Lower-cases a domain for the block list, or returns null if it is not a valid DNS name. */
export function normalizeDomain(input: unknown): string | null {
	if (typeof input !== "string") return null;
	const d = input.trim().toLowerCase().replace(/^\*\./, "").replace(/\.$/, "");
	if (!d || d.length > 253 || !d.includes(".")) return null;
	try {
		const host = new URL(`http://${d}`).hostname;
		if (host !== d || isIpLiteral(host)) return null;
		return host;
	} catch {
		return null;
	}
}

/** True if `host` or any parent domain of it is on the block list. */
export async function isBlocked(env: Env, host: string): Promise<boolean> {
	const parts = host.split(".");
	const candidates: string[] = [];
	for (let i = 0; i < parts.length - 1; i++) candidates.push(parts.slice(i).join("."));
	if (candidates.length === 0) return false;
	const placeholders = candidates.map(() => "?").join(",");
	const row = await env.DB.prepare(`SELECT 1 FROM blocked_domains WHERE domain IN (${placeholders}) LIMIT 1`)
		.bind(...candidates)
		.first();
	return row !== null;
}

function isIpLiteral(host: string): boolean {
	// The URL parser has already turned decimal/hex/octal IPv4 forms into dotted quads.
	return host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}
