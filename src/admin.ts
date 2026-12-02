import { clientIp, json, readJsonObject } from "./http";
import { ID_PATTERN } from "./ids";
import { normalizeDomain } from "./url-policy";

export type AdminAuth = "none" | "ok" | "invalid";

/**
 * Checks `Authorization: Bearer <key>` against the ADMIN_KEY_HASH secret (sha256 hex).
 * Only the hash is stored, and the comparison is constant-time.
 */
export async function authenticateAdmin(request: Request, env: Env): Promise<AdminAuth> {
	const header = request.headers.get("Authorization");
	if (header === null) return "none";
	const match = header.match(/^Bearer ([A-Za-z0-9_-]{20,200})$/);
	if (!match || !env.ADMIN_KEY_HASH || env.ADMIN_KEY_HASH.length !== 64) return "invalid";
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(match[1]));
	const actual = new TextEncoder().encode(toHex(digest));
	const expected = new TextEncoder().encode(env.ADMIN_KEY_HASH.toLowerCase());
	return crypto.subtle.timingSafeEqual(actual, expected) ? "ok" : "invalid";
}

/** Response for a bad key: rate-limited per IP so repeated guesses get 429. */
export async function rejectAdmin(request: Request, env: Env, extraHeaders: Record<string, string>): Promise<Response> {
	const { success } = await env.ADMIN_AUTH_LIMITER.limit({ key: clientIp(request) });
	return success
		? json({ error: "unauthorized" }, 401, extraHeaders)
		: json({ error: "rate_limited" }, 429, extraHeaders);
}

// Everything under /api/admin/, after the key was verified.
export async function handleAdmin(request: Request, env: Env, path: string): Promise<Response> {
	const method = request.method;
	const url = new URL(request.url);

	if (path === "/api/admin/me" && method === "GET") return json({ admin: true });

	if (path === "/api/admin/links" && method === "GET") {
		const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
		// Paged by rowid (insertion order); created_at has one-second resolution and ties.
		const before = Number(url.searchParams.get("before")) || Number.MAX_SAFE_INTEGER;
		const { results } = await env.DB.prepare(
			"SELECT rowid AS cursor, id, url, created_by, created_at, disabled_at FROM links WHERE rowid < ? ORDER BY rowid DESC LIMIT ?",
		)
			.bind(before, limit)
			.all<{ cursor: number }>();
		const next = results.length === limit ? results[results.length - 1].cursor : null;
		return json({ links: results, next });
	}

	const toggle = path.match(/^\/api\/admin\/links\/([^/]+)\/(disable|enable)$/);
	if (toggle && method === "POST") {
		const [, id, action] = toggle;
		if (!ID_PATTERN.test(id)) return json({ error: "not_found" }, 404);
		const result = await env.DB.prepare(
			action === "disable"
				? "UPDATE links SET disabled_at = unixepoch() WHERE id = ? AND disabled_at IS NULL"
				: "UPDATE links SET disabled_at = NULL WHERE id = ?",
		)
			.bind(id)
			.run();
		const exists = await env.DB.prepare("SELECT disabled_at FROM links WHERE id = ?").bind(id).first();
		if (!exists) return json({ error: "not_found" }, 404);
		return json({ id, disabled: action === "disable", changed: result.meta.changes > 0 });
	}

	if (path === "/api/admin/blocked-domains" && method === "GET") {
		const { results } = await env.DB.prepare("SELECT domain, created_at FROM blocked_domains ORDER BY domain").all();
		return json({ domains: results });
	}
	if (path === "/api/admin/blocked-domains" && method === "POST") {
		const parsed = await readJsonObject(request, 4096);
		if (!parsed.ok) return parsed.res;
		const domain = normalizeDomain(parsed.body.domain);
		if (!domain) return json({ error: "invalid_domain" }, 400);
		await env.DB.prepare("INSERT OR IGNORE INTO blocked_domains (domain) VALUES (?)").bind(domain).run();
		return json({ domain }, 201);
	}
	const unblock = path.match(/^\/api\/admin\/blocked-domains\/([^/]+)$/);
	if (unblock && method === "DELETE") {
		const domain = normalizeDomain(decodeURIComponent(unblock[1]));
		if (!domain) return json({ error: "invalid_domain" }, 400);
		await env.DB.prepare("DELETE FROM blocked_domains WHERE domain = ?").bind(domain).run();
		return json({ domain, blocked: false });
	}

	// Register or update a client site for the share API (Mode A/B).
	if (path === "/api/admin/apps" && method === "POST") {
		const parsed = await readJsonObject(request, 8192);
		if (!parsed.ok) return parsed.res;
		const { appId, baseUrl, origins } = parsed.body;
		if (typeof appId !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(appId)) {
			return json({ error: "invalid_app_id" }, 400);
		}
		const base = httpsUrl(baseUrl);
		if (!base) return json({ error: "invalid_base_url" }, 400);
		if (!Array.isArray(origins) || origins.length === 0 || origins.length > 10) {
			return json({ error: "invalid_origins" }, 400);
		}
		const cleanOrigins: string[] = [];
		for (const o of origins) {
			const u = httpsUrl(o);
			if (!u || u.origin !== o) return json({ error: "invalid_origins" }, 400);
			cleanOrigins.push(u.origin);
		}
		await env.DB.batch([
			env.DB.prepare(
				"INSERT INTO apps (app_id, base_url) VALUES (?, ?) ON CONFLICT(app_id) DO UPDATE SET base_url = excluded.base_url",
			).bind(appId, base.href),
			env.DB.prepare("DELETE FROM app_origins WHERE app_id = ?").bind(appId),
			...cleanOrigins.map((o) => env.DB.prepare("INSERT INTO app_origins (app_id, origin) VALUES (?, ?)").bind(appId, o)),
		]);
		return json({ appId, baseUrl: base.href, origins: cleanOrigins }, 201);
	}

	return json({ error: "not_found" }, 404);
}

function httpsUrl(value: unknown): URL | null {
	if (typeof value !== "string") return null;
	try {
		const u = new URL(value);
		return u.protocol === "https:" && !u.username && !u.password ? u : null;
	} catch {
		return null;
	}
}

function toHex(buf: ArrayBuffer): string {
	return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
