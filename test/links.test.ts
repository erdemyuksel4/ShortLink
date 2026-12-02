import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const BASE = "https://short.test";
let ipCounter = 0;
const nextIp = () => `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

type LinkRes = { id: string; shortUrl: string; url: string; error?: string };

function admin(path: string, init: RequestInit = {}, key: string | null = env.TEST_ADMIN_KEY) {
	const headers = new Headers(init.headers);
	if (key) headers.set("Authorization", `Bearer ${key}`);
	if (!headers.has("CF-Connecting-IP")) headers.set("CF-Connecting-IP", nextIp());
	if (init.body) headers.set("Content-Type", "application/json");
	return exports.default.fetch(`${BASE}${path}`, { ...init, headers });
}

const shorten = (body: Record<string, unknown>, key?: string | null) =>
	admin("/api/links", { method: "POST", body: JSON.stringify(body) }, key === undefined ? env.TEST_ADMIN_KEY : key);

const follow = (id: string) => exports.default.fetch(`${BASE}/${id}`, { redirect: "manual" });

describe("admin key", () => {
	it("is required for creating links and admin routes", async () => {
		expect((await shorten({ url: "https://example.com" }, null)).status).toBe(401);
		expect((await admin("/api/admin/me", {}, null)).status).toBe(401);
		expect((await admin("/api/admin/me")).status).toBe(200);
	});

	it("rejects a wrong key, then rate limits guesses", async () => {
		const statuses: number[] = [];
		for (let i = 0; i < 8; i++) {
			const res = await admin("/api/admin/me", { headers: { "CF-Connecting-IP": "10.201.0.1" } }, "wrong-key-wrong-key-wrong-key");
			statuses.push(res.status);
		}
		expect(statuses[0]).toBe(401);
		expect(statuses).toContain(429);
	});

	it("refuses browser requests, even with the right key", async () => {
		const res = await admin("/api/admin/me", { headers: { Origin: "https://erdemyuksel4.github.io" } });
		expect(res.status).toBe(403);
		expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
		const preflight = await exports.default.fetch(`${BASE}/api/links`, {
			method: "OPTIONS",
			headers: { Origin: "https://evil.example" },
		});
		expect(preflight.headers.get("Access-Control-Allow-Origin")).toBeNull();
	});
});

describe("short links", () => {
	it("creates a link that redirects to the URL", async () => {
		const res = await shorten({ url: "https://example.com/a?b=1#c" });
		expect(res.status).toBe(201);
		const body = await res.json<LinkRes>();
		expect(body.id).toMatch(/^[A-Za-z0-9_-]{7}$/);
		expect(body.shortUrl).toBe(`${BASE}/${body.id}`);
		const r = await follow(body.id);
		expect(r.status).toBe(302);
		expect(r.headers.get("Location")).toBe("https://example.com/a?b=1#c");
		expect(r.headers.get("X-Content-Type-Options")).toBe("nosniff");
	});

	it("supports custom aliases", async () => {
		expect((await shorten({ url: "https://example.com", alias: "my-link" })).status).toBe(201);
		expect((await follow("my-link")).headers.get("Location")).toBe("https://example.com/");
		expect((await shorten({ url: "https://example.org", alias: "my-link" })).status).toBe(409);
		expect((await shorten({ url: "https://example.org", alias: "admin" })).status).toBe(400);
		expect((await shorten({ url: "https://example.org", alias: "a/b" })).status).toBe(400);
	});

	it("rejects unsafe or invalid URLs", async () => {
		const cases: Record<string, string> = {
			"javascript:alert(1)": "unsupported_scheme",
			"data:text/html,hi": "unsupported_scheme",
			"ftp://example.com/x": "unsupported_scheme",
			"https://user:pw@example.com": "credentials_in_url",
			"http://127.0.0.1/": "ip_address_not_allowed",
			"http://2130706433/": "ip_address_not_allowed",
			"http://0x7f.1/": "ip_address_not_allowed",
			"http://[::1]/": "ip_address_not_allowed",
			"http://localhost:8080/": "local_address_not_allowed",
			"http://printer.local/": "local_address_not_allowed",
			"http://intranet/": "local_address_not_allowed",
			"https://short.test/abc1234": "self_link",
			"not a url": "invalid_url",
		};
		for (const [url, error] of Object.entries(cases)) {
			const res = await shorten({ url });
			expect(res.status, url).toBe(400);
			expect((await res.json<LinkRes>()).error, url).toBe(error);
		}
	});

	it("enforces the URL length limit", async () => {
		const url = "https://example.com/" + "a".repeat(Number(env.MAX_URL_LENGTH));
		expect((await (await shorten({ url })).json<LinkRes>()).error).toBe("url_too_long");
	});

	it("returns 404 for unknown ids", async () => {
		expect((await follow("unknown1")).status).toBe(404);
		expect((await exports.default.fetch(`${BASE}/`)).status).toBe(404);
	});

	it("never lets a link target change", async () => {
		const { id } = await (await shorten({ url: "https://example.com/fixed" })).json<LinkRes>();
		await expect(env.DB.prepare("UPDATE links SET url = 'https://evil.example' WHERE id = ?").bind(id).run()).rejects.toThrow(
			/immutable/,
		);
	});
});

describe("moderation", () => {
	it("disables and re-enables a link", async () => {
		const { id } = await (await shorten({ url: "https://example.com/x" })).json<LinkRes>();
		expect((await admin(`/api/admin/links/${id}/disable`, { method: "POST" })).status).toBe(200);
		expect((await follow(id)).status).toBe(410);
		expect((await admin(`/api/admin/links/${id}/enable`, { method: "POST" })).status).toBe(200);
		expect((await follow(id)).status).toBe(302);
	});

	it("blocks a domain for new links and existing ones", async () => {
		const { id } = await (await shorten({ url: "https://sub.phish.example/x" })).json<LinkRes>();
		const add = await admin("/api/admin/blocked-domains", { method: "POST", body: JSON.stringify({ domain: "phish.example" }) });
		expect(add.status).toBe(201);
		expect((await follow(id)).status).toBe(410);
		expect((await (await shorten({ url: "https://a.phish.example/" })).json<LinkRes>()).error).toBe("domain_blocked");

		expect((await admin("/api/admin/blocked-domains/phish.example", { method: "DELETE" })).status).toBe(200);
		expect((await follow(id)).status).toBe(302);
	});

	it("lists recent links, newest first", async () => {
		await shorten({ url: "https://example.com/listed" });
		const { links } = await (await admin("/api/admin/links?limit=1")).json<{ links: { url: string }[] }>();
		expect(links[0].url).toBe("https://example.com/listed");
	});

	it("registers an app for the share API", async () => {
		const res = await admin("/api/admin/apps", {
			method: "POST",
			body: JSON.stringify({
				appId: "proje2",
				baseUrl: "https://erdemyuksel4.github.io/Proje2/",
				origins: ["https://erdemyuksel4.github.io"],
			}),
		});
		expect(res.status).toBe(201);
		const bad = await admin("/api/admin/apps", {
			method: "POST",
			body: JSON.stringify({ appId: "x", baseUrl: "http://insecure.example/", origins: ["https://a.example"] }),
		});
		expect(bad.status).toBe(400);
	});
});
