import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const SITE = "https://erdemyuksel4.github.io";
const BASE = "https://short.test";
let ipCounter = 0;
const nextIp = () => `10.1.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;

type LinkRes = { id: string; shortUrl: string; url: string; error?: string };

function shorten(
	body: Record<string, unknown>,
	{ origin = SITE as string | null, ip = nextIp(), key = null as string | null } = {},
) {
	const headers: Record<string, string> = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
	if (origin) headers.Origin = origin;
	if (key) headers.Authorization = `Bearer ${key}`;
	return exports.default.fetch(`${BASE}/api/links`, { method: "POST", headers, body: JSON.stringify(body) });
}

function admin(path: string, init: RequestInit = {}, key = env.TEST_ADMIN_KEY) {
	const headers = new Headers(init.headers);
	headers.set("Authorization", `Bearer ${key}`);
	headers.set("CF-Connecting-IP", nextIp());
	if (init.body) headers.set("Content-Type", "application/json");
	return exports.default.fetch(`${BASE}${path}`, { ...init, headers });
}

const follow = (id: string) => exports.default.fetch(`${BASE}/${id}`, { redirect: "manual" });

describe("public shortening", () => {
	it("creates a link that redirects to the URL", async () => {
		const res = await shorten({ url: "https://example.com/a?b=1#c", turnstileToken: "good" });
		expect(res.status).toBe(201);
		expect(res.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
		const body = await res.json<LinkRes>();
		expect(body.shortUrl).toBe(`${BASE}/${body.id}`);
		const r = await follow(body.id);
		expect(r.status).toBe(302);
		expect(r.headers.get("Location")).toBe("https://example.com/a?b=1#c");
	});

	it("requires a valid Turnstile token for this site and action", async () => {
		for (const token of [undefined, "", "bad", "wrong-host", "wrong-action"]) {
			const res = await shorten({ url: "https://example.com", turnstileToken: token });
			expect(res.status, String(token)).toBe(403);
		}
	});

	it("only accepts requests from the site origin", async () => {
		expect((await shorten({ url: "https://example.com", turnstileToken: "good" }, { origin: null })).status).toBe(403);
		const evil = await shorten({ url: "https://example.com", turnstileToken: "good" }, { origin: "https://evil.example" });
		expect(evil.status).toBe(403);
		expect(evil.headers.get("Access-Control-Allow-Origin")).toBeNull();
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
			const res = await shorten({ url, turnstileToken: "good" });
			expect(res.status, url).toBe(400);
			expect((await res.json<LinkRes>()).error, url).toBe(error);
		}
	});

	it("enforces the public URL length limit", async () => {
		const max = Number(env.PUBLIC_MAX_URL_LENGTH);
		const url = "https://example.com/" + "a".repeat(max);
		const res = await shorten({ url, turnstileToken: "good" });
		expect((await res.json<LinkRes>()).error).toBe("url_too_long");
	});

	it("does not let the public pick an alias", async () => {
		const res = await shorten({ url: "https://example.com", alias: "mine", turnstileToken: "good" });
		expect(res.status).toBe(403);
	});

	it("rate limits per IP", async () => {
		const ip = "10.200.0.1";
		const statuses: number[] = [];
		for (let i = 0; i < 15; i++) {
			statuses.push((await shorten({ url: `https://example.com/${i}`, turnstileToken: "good" }, { ip })).status);
		}
		expect(statuses).toContain(429);
	});
});

describe("admin key", () => {
	it("rejects a wrong key, then rate limits guesses", async () => {
		const ip = "10.201.0.1";
		const statuses: number[] = [];
		for (let i = 0; i < 8; i++) {
			const res = await exports.default.fetch(`${BASE}/api/admin/me`, {
				headers: { Authorization: "Bearer wrong-key-wrong-key-wrong-key", "CF-Connecting-IP": ip },
			});
			statuses.push(res.status);
		}
		expect(statuses[0]).toBe(401);
		expect(statuses).toContain(429);
	});

	it("requires the key for admin routes", async () => {
		expect((await exports.default.fetch(`${BASE}/api/admin/me`)).status).toBe(401);
		expect((await admin("/api/admin/me")).status).toBe(200);
	});

	it("lets the admin shorten without Turnstile, with an alias and a longer URL", async () => {
		const long = "https://example.com/" + "a".repeat(Number(env.PUBLIC_MAX_URL_LENGTH));
		const res = await shorten({ url: long, alias: "my-link" }, { origin: null, key: env.TEST_ADMIN_KEY });
		expect(res.status).toBe(201);
		expect((await res.json<LinkRes>()).id).toBe("my-link");
		expect((await follow("my-link")).headers.get("Location")).toBe(long);

		const again = await shorten({ url: "https://example.org", alias: "my-link" }, { key: env.TEST_ADMIN_KEY });
		expect(again.status).toBe(409);
		const reserved = await shorten({ url: "https://example.org", alias: "admin" }, { key: env.TEST_ADMIN_KEY });
		expect(reserved.status).toBe(400);
	});

	it("still applies the URL policy to the admin", async () => {
		const res = await shorten({ url: "javascript:alert(1)" }, { key: env.TEST_ADMIN_KEY });
		expect(res.status).toBe(400);
	});

	it("disables and re-enables a link", async () => {
		const { id } = await (await shorten({ url: "https://example.com/x", turnstileToken: "good" })).json<LinkRes>();
		expect((await admin(`/api/admin/links/${id}/disable`, { method: "POST" })).status).toBe(200);
		expect((await follow(id)).status).toBe(410);
		expect((await admin(`/api/admin/links/${id}/enable`, { method: "POST" })).status).toBe(200);
		expect((await follow(id)).status).toBe(302);
	});

	it("blocks a domain for new links and existing ones", async () => {
		const { id } = await (await shorten({ url: "https://sub.phish.example/x", turnstileToken: "good" })).json<LinkRes>();
		const add = await admin("/api/admin/blocked-domains", { method: "POST", body: JSON.stringify({ domain: "phish.example" }) });
		expect(add.status).toBe(201);
		expect((await follow(id)).status).toBe(410);
		const res = await shorten({ url: "https://a.phish.example/", turnstileToken: "good" });
		expect((await res.json<LinkRes>()).error).toBe("domain_blocked");

		expect((await admin("/api/admin/blocked-domains/phish.example", { method: "DELETE" })).status).toBe(200);
		expect((await follow(id)).status).toBe(302);
	});

	it("lists recent links", async () => {
		await shorten({ url: "https://example.com/listed", turnstileToken: "good" });
		const res = await admin("/api/admin/links?limit=5");
		const { links } = await res.json<{ links: { url: string }[] }>();
		expect(links.some((l) => l.url === "https://example.com/listed")).toBe(true);
	});

	it("registers an app for the share API", async () => {
		const res = await admin("/api/admin/apps", {
			method: "POST",
			body: JSON.stringify({ appId: "proje2", baseUrl: "https://erdemyuksel4.github.io/Proje2/", origins: [SITE] }),
		});
		expect(res.status).toBe(201);
		const bad = await admin("/api/admin/apps", {
			method: "POST",
			body: JSON.stringify({ appId: "x", baseUrl: "http://insecure.example/", origins: [SITE] }),
		});
		expect(bad.status).toBe(400);
	});

	it("never lets a link target change", async () => {
		const { id } = await (await shorten({ url: "https://example.com/fixed", turnstileToken: "good" })).json<LinkRes>();
		await expect(env.DB.prepare("UPDATE links SET url = 'https://evil.example' WHERE id = ?").bind(id).run()).rejects.toThrow(
			/immutable/,
		);
	});
});

describe("site", () => {
	it("redirects the root to the site", async () => {
		const res = await exports.default.fetch(`${BASE}/`, { redirect: "manual" });
		expect(res.headers.get("Location")).toBe(env.SITE_URL);
	});

	it("answers preflight for the site with Authorization allowed", async () => {
		const res = await exports.default.fetch(`${BASE}/api/links`, { method: "OPTIONS", headers: { Origin: SITE } });
		expect(res.status).toBe(204);
		expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
	});
});
