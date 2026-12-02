import { json, readJsonObject, text } from "./http";
import { ID_PATTERN, RESERVED_IDS, idTaken, insertWithNewId } from "./ids";
import { shareRedirectTarget } from "./shares";
import { checkUrl, isBlocked } from "./url-policy";

const MAX_BODY_BYTES = 16 * 1024;

// POST /api/links — admin only (the caller has already verified the key).
export async function createLink(request: Request, env: Env): Promise<Response> {
	const parsed = await readJsonObject(request, MAX_BODY_BYTES);
	if (!parsed.ok) return parsed.res;
	const { url, alias } = parsed.body;

	const selfHost = new URL(request.url).hostname;
	const checked = checkUrl(url, Number(env.MAX_URL_LENGTH), selfHost);
	if (!checked.ok) return json({ error: checked.error }, 400);
	if (await isBlocked(env, checked.host)) return json({ error: "domain_blocked" }, 400);

	const hasAlias = alias !== undefined && alias !== null && alias !== "";
	if (hasAlias && (typeof alias !== "string" || !ID_PATTERN.test(alias) || RESERVED_IDS.has(alias.toLowerCase()))) {
		return json({ error: "invalid_alias" }, 400);
	}

	const insert = (id: string) =>
		env.DB.prepare("INSERT INTO links (id, url, created_by) VALUES (?, ?, 'admin')").bind(id, checked.url).run();

	let id: string;
	if (hasAlias) {
		id = alias as string;
		if (await idTaken(env, id)) return json({ error: "alias_taken" }, 409);
		try {
			await insert(id);
		} catch (err) {
			if (String(err).includes("UNIQUE")) return json({ error: "alias_taken" }, 409);
			throw err;
		}
	} else {
		id = await insertWithNewId(env, insert);
	}
	return json({ id, shortUrl: `${new URL(request.url).origin}/${id}`, url: checked.url }, 201);
}

// GET /:id — a short link, else a share (Mode B).
export async function redirect(env: Env, id: string): Promise<Response> {
	if (!ID_PATTERN.test(id)) return text("Not found", 404);

	const link = await env.DB.prepare("SELECT url, disabled_at FROM links WHERE id = ?")
		.bind(id)
		.first<{ url: string; disabled_at: number | null }>();
	if (link) {
		// The block list is re-checked here so blocking a domain also kills links created before.
		if (link.disabled_at !== null || (await isBlocked(env, new URL(link.url).hostname))) {
			return text("This link has been disabled.", 410);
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
