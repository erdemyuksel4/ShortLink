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

	// Public-link and admin endpoints: CORS only for the shortener site.
	if (path === "/api/links" || path.startsWith("/api/admin/")) {
		const fromSite = origin === env.SITE_ORIGIN;
		const cors = fromSite ? corsHeaders(origin) : { Vary: "Origin" };
		if (origin !== null && !fromSite) return json({ error: "origin_not_allowed" }, 403, cors);
		if (method === "OPTIONS") {
			return new Response(null, {
				status: 204,
				headers: {
					...cors,
					"Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
					"Access-Control-Allow-Headers": "Content-Type, Authorization",
					"Access-Control-Max-Age": "86400",
				},
			});
		}
		const res = await routeSiteApi(request, env, path, method, origin);
		for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
		return res;
	}

	if (path.startsWith("/api/")) {
		if (method === "OPTIONS") return sharePreflight(env, origin);
		if (path === "/api/create" && method === "POST") return createShare(request, env, origin);
		const getMatch = path.match(/^\/api\/get\/([^/]+)$/);
		if (getMatch && method === "GET") return getShare(env, getMatch[1], origin);
		return json({ error: "not_found" }, 404);
	}

	if (path === "/" && (method === "GET" || method === "HEAD")) {
		return new Response(null, { status: 302, headers: { Location: env.SITE_URL } });
	}
	const idMatch = path.match(/^\/([^/]+)$/);
	if (idMatch && (method === "GET" || method === "HEAD")) return redirect(env, idMatch[1]);
	return json({ error: "not_found" }, 404);
}

async function routeSiteApi(
	request: Request,
	env: Env,
	path: string,
	method: string,
	origin: string | null,
): Promise<Response> {
	const auth = await authenticateAdmin(request, env);
	if (auth === "invalid") return rejectAdmin(request, env, {});
	if (path === "/api/links" && method === "POST") return createLink(request, env, origin, auth === "ok");
	if (path.startsWith("/api/admin/")) {
		if (auth !== "ok") return json({ error: "unauthorized" }, 401);
		return handleAdmin(request, env, path);
	}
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
