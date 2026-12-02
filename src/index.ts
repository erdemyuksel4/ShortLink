import { authenticateAdmin, handleAdmin, rejectAdmin } from "./admin";
import { corsHeaders, json } from "./http";
import { createLink, redirect } from "./links";
import { createShare, getShare, isRegisteredOrigin } from "./shares";

export default {
	async fetch(request, env): Promise<Response> {
		let res: Response;
		try {
			res = await route(request, env);
		} catch (err) {
			console.error(err);
			res = json({ error: "internal_error" }, 500);
		}
		res.headers.set("X-Content-Type-Options", "nosniff");
		res.headers.set("X-Frame-Options", "DENY");
		res.headers.set("Referrer-Policy", "no-referrer");
		return res;
	},
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env): Promise<Response> {
	const path = new URL(request.url).pathname;
	const method = request.method;
	const origin = request.headers.get("Origin");

	// Admin endpoints are for the CLI only: no CORS, and any browser request (it carries Origin) is refused.
	if (path === "/api/links" || path.startsWith("/api/admin/")) {
		if (origin !== null) return json({ error: "origin_not_allowed" }, 403);
		const auth = await authenticateAdmin(request, env);
		if (auth === "invalid") return rejectAdmin(request, env);
		if (auth !== "ok") return json({ error: "unauthorized" }, 401);
		if (path === "/api/links") return method === "POST" ? createLink(request, env) : json({ error: "not_found" }, 404);
		return handleAdmin(request, env, path);
	}

	if (path.startsWith("/api/")) {
		if (method === "OPTIONS") return sharePreflight(env, origin);
		if (path === "/api/create" && method === "POST") return createShare(request, env, origin);
		const getMatch = path.match(/^\/api\/get\/([^/]+)$/);
		if (getMatch && method === "GET") return getShare(env, getMatch[1], origin);
		return json({ error: "not_found" }, 404);
	}

	const idMatch = path.match(/^\/([^/]+)$/);
	if (idMatch && (method === "GET" || method === "HEAD")) return redirect(env, idMatch[1]);
	return json({ error: "not_found" }, 404);
}

// Preflight for the share API has no body, so the appId is unknown: allow any origin registered for some app.
// The POST itself checks the origin against the specific app.
async function sharePreflight(env: Env, origin: string | null): Promise<Response> {
	if (!origin) return new Response(null, { status: 204 });
	if (!(await isRegisteredOrigin(env, origin))) return new Response(null, { status: 403, headers: { Vary: "Origin" } });
	return new Response(null, {
		status: 204,
		headers: {
			...corsHeaders(origin),
			"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
			"Access-Control-Allow-Headers": "Content-Type",
			"Access-Control-Max-Age": "86400",
		},
	});
}
