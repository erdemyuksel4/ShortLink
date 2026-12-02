import { clientIp, corsHeaders, json, readJsonObject } from "./http";
import { ID_PATTERN, insertWithNewId } from "./ids";

const APP_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
// Room for the {"appId": ..., "payload": ...} envelope on top of the payload itself.
const ENVELOPE_OVERHEAD_BYTES = 1024;

export async function isRegisteredOrigin(env: Env, origin: string): Promise<boolean> {
	const row = await env.DB.prepare("SELECT 1 FROM app_origins WHERE origin = ? LIMIT 1").bind(origin).first();
	return row !== null;
}

async function originAllowedForApp(env: Env, appId: string, origin: string): Promise<boolean> {
	const row = await env.DB.prepare("SELECT 1 FROM app_origins WHERE app_id = ? AND origin = ?")
		.bind(appId, origin)
		.first();
	return row !== null;
}

// POST /api/create
export async function createShare(request: Request, env: Env, origin: string | null): Promise<Response> {
	const { success } = await env.CREATE_LIMITER.limit({ key: clientIp(request) });
	if (!success) return json({ error: "rate_limited" }, 429, origin ? corsHeaders(origin) : {});

	const maxPayload = Number(env.MAX_PAYLOAD_BYTES);
	const parsed = await readJsonObject(request, maxPayload + ENVELOPE_OVERHEAD_BYTES);
	if (!parsed.ok) return parsed.res;
	const { appId, payload } = parsed.body;
	if (typeof appId !== "string" || !APP_ID_PATTERN.test(appId)) return json({ error: "invalid_app_id" }, 400);
	if (payload === undefined || payload === null) return json({ error: "missing_payload" }, 400);

	// The browser sets Origin and scripts cannot forge it; non-browser clients are held back by the rate limit.
	if (!origin) return json({ error: "origin_required" }, 403);
	if (!(await originAllowedForApp(env, appId, origin))) return json({ error: "origin_not_allowed" }, 403);

	const stored = JSON.stringify(payload);
	if (new TextEncoder().encode(stored).byteLength > maxPayload) {
		return json({ error: "payload_too_large" }, 413, corsHeaders(origin));
	}

	const id = await insertWithNewId(env, (id) =>
		env.DB.prepare("INSERT INTO shares (id, app_id, payload) VALUES (?, ?, ?)").bind(id, appId, stored).run(),
	);
	return json({ id }, 201, corsHeaders(origin));
}

// GET /api/get/:id
export async function getShare(env: Env, id: string, origin: string | null): Promise<Response> {
	if (!ID_PATTERN.test(id)) return json({ error: "not_found" }, 404);
	const row = await env.DB.prepare("SELECT app_id, payload, created_at FROM shares WHERE id = ?")
		.bind(id)
		.first<{ app_id: string; payload: string; created_at: number }>();

	let cors: Record<string, string> = { Vary: "Origin" };
	if (origin && row && (await originAllowedForApp(env, row.app_id, origin))) cors = corsHeaders(origin);
	if (!row) return json({ error: "not_found" }, 404, cors);

	const text = `{"appId":${JSON.stringify(row.app_id)},"createdAt":${row.created_at},"payload":${row.payload}}`;
	return new Response(text, {
		headers: {
			...cors,
			"Content-Type": "application/json",
			// Entries are immutable, so they can be cached forever.
			"Cache-Control": "public, max-age=31536000, immutable",
		},
	});
}

// Mode B: the registered base_url of the share's app, never a URL from the request.
export async function shareRedirectTarget(env: Env, id: string): Promise<string | null> {
	const row = await env.DB.prepare(
		"SELECT apps.base_url FROM shares JOIN apps ON apps.app_id = shares.app_id WHERE shares.id = ?",
	)
		.bind(id)
		.first<{ base_url: string }>();
	return row ? row.base_url.split("#")[0] + "#s=" + id : null;
}
