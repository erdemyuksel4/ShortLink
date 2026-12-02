import { clientIp, json, readJsonObject, text } from "./http";
import { ID_PATTERN, RESERVED_IDS, idTaken, insertWithNewId } from "./ids";
import { shareRedirectTarget } from "./shares";
import { verifyTurnstile } from "./turnstile";
import { checkUrl, isBlocked } from "./url-policy";

const MAX_BODY_BYTES = 16 * 1024;

// POST /api/links. `admin` is true only after the admin key was verified.
export async function createLink(request: Request, env: Env, origin: string | null, admin: boolean): Promise<Response> {
	const ip = clientIp(request);
	if (!admin) {
		if (origin !== env.SITE_ORIGIN) return json({ error: "origin_not_allowed" }, 403);
		const { success } = await env.LINK_LIMITER.limit({ key: ip });
		if (!success) return json({ error: "rate_limited" }, 429);
	}

	const parsed = await readJsonObject(request, MAX_BODY_BYTES);
	if (!parsed.ok) return parsed.res;
	const { url, alias, turnstileToken } = parsed.body;

	const selfHost = new URL(request.url).hostname;
	const maxLength = Number(admin ? env.ADMIN_MAX_URL_LENGTH : env.PUBLIC_MAX_URL_LENGTH);
	const checked = checkUrl(url, maxLength, selfHost);
	if (!checked.ok) return json({ error: checked.error }, 400);
	if (await isBlocked(env, checked.host)) return json({ error: "domain_blocked" }, 400);

	if (alias !== undefined && alias !== null && alias !== "") {
		if (!admin) return json({ error: "alias_requires_admin" }, 403);
		if (typeof alias !== "string" || !ID_PATTERN.test(alias) || RESERVED_IDS.has(alias.toLowerCase())) {
			return json({ error: "invalid_alias" }, 400);
		}
	}

	// Checked last: a Turnstile token can be verified only once, so cheap rejections come first.
	if (!admin && !(await verifyTurnstile(env, turnstileToken, ip))) return json({ error: "captcha_failed" }, 403);

	const createdBy = admin ? "admin" : "public";
	const insert = (id: string) =>
		env.DB.prepare("INSERT INTO links (id, url, created_by) VALUES (?, ?, ?)").bind(id, checked.url, createdBy).run();

	let id: string;
	if (typeof alias === "string" && alias !== "") {
		if (await idTaken(env, alias)) return json({ error: "alias_taken" }, 409);
		try {
			await insert(alias);
		} catch (err) {
			if (String(err).includes("UNIQUE")) return json({ error: "alias_taken" }, 409);
			throw err;
		}
		id = alias;
	} else {
		id = await insertWithNewId(env, insert);
	}
	return json({ id, shortUrl: `${new URL(request.url).origin}/${id}`, url: checked.url }, 201);
}

// GET /:id — a public link, else a share (Mode B).
export async function redirect(env: Env, id: string): Promise<Response> {
	if (!ID_PATTERN.test(id)) return text("Not found", 404);

	const link = await env.DB.prepare("SELECT url, disabled_at FROM links WHERE id = ?")
		.bind(id)
		.first<{ url: string; disabled_at: number | null }>();
	if (link) {
		// The block list is re-checked here so blocking a domain also kills links created before.
		if (link.disabled_at !== null || (await isBlocked(env, new URL(link.url).hostname))) {
			return text("This link has been disabled.\nBu link devre dışı bırakıldı.", 410);
		}
		return new Response(null, {
			status: 302,
			// Short cache so a takedown takes effect quickly.
			headers: { Location: link.url, "Cache-Control": "private, max-age=300", "X-Robots-Tag": "noindex" },
		});
	}

	const target = await shareRedirectTarget(env, id);
	if (target) return new Response(null, { status: 302, headers: { Location: target } });
	return text("Not found", 404);
}
