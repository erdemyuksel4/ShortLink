import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

const ORIGIN = "https://erdemyuksel4.github.io";
const BASE = "https://short.test";
let ipCounter = 0;

function nextIp() {
	return `10.0.0.${++ipCounter}`;
}

function create(body: unknown, { origin = ORIGIN as string | null, ip = nextIp() } = {}) {
	const headers: Record<string, string> = { "Content-Type": "application/json", "CF-Connecting-IP": ip };
	if (origin) headers.Origin = origin;
	return exports.default.fetch(`${BASE}/api/create`, {
		method: "POST",
		headers,
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
}

describe("create + get", () => {
	it("stores a payload and returns it unchanged", async () => {
		const payload = { circuit: [1, 2, 3], name: "ünicode ✓" };
		const res = await create({ appId: "assemblysim", payload });
		expect(res.status).toBe(201);
		expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
		const { id } = await res.json<{ id: string }>();
		expect(id).toMatch(/^[A-Za-z0-9_-]{7}$/);

		const got = await exports.default.fetch(`${BASE}/api/get/${id}`, { headers: { Origin: ORIGIN } });
		expect(got.status).toBe(200);
		expect(got.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
		expect(got.headers.get("Cache-Control")).toContain("immutable");
		const body = await got.json<{ appId: string; payload: unknown }>();
		expect(body.appId).toBe("assemblysim");
		expect(body.payload).toEqual(payload);
	});

	it("accepts a plain string payload", async () => {
		const res = await create({ appId: "assemblysim", payload: "N4IgdghgtgpiBcIDKAXA" });
		const { id } = await res.json<{ id: string }>();
		const got = await exports.default.fetch(`${BASE}/api/get/${id}`);
		expect((await got.json<{ payload: unknown }>()).payload).toBe("N4IgdghgtgpiBcIDKAXA");
	});

	it("returns 404 for unknown ids", async () => {
		const got = await exports.default.fetch(`${BASE}/api/get/nope123`);
		expect(got.status).toBe(404);
	});

	it("does not grant CORS to origins of other apps", async () => {
		const { id } = await (await create({ appId: "assemblysim", payload: 1 })).json<{ id: string }>();
		const got = await exports.default.fetch(`${BASE}/api/get/${id}`, { headers: { Origin: "https://evil.example" } });
		expect(got.headers.get("Access-Control-Allow-Origin")).toBeNull();
	});
});

describe("origin lock", () => {
	it("rejects unregistered origins", async () => {
		const res = await create({ appId: "assemblysim", payload: 1 }, { origin: "https://evil.example" });
		expect(res.status).toBe(403);
	});

	it("rejects requests without an Origin", async () => {
		const res = await create({ appId: "assemblysim", payload: 1 }, { origin: null });
		expect(res.status).toBe(403);
	});

	it("rejects unknown apps", async () => {
		const res = await create({ appId: "nosuchapp", payload: 1 });
		expect(res.status).toBe(403);
	});

	it("answers preflight only for registered origins", async () => {
		const ok = await exports.default.fetch(`${BASE}/api/create`, { method: "OPTIONS", headers: { Origin: ORIGIN } });
		expect(ok.status).toBe(204);
		expect(ok.headers.get("Access-Control-Allow-Methods")).toContain("POST");
		const bad = await exports.default.fetch(`${BASE}/api/create`, {
			method: "OPTIONS",
			headers: { Origin: "https://evil.example" },
		});
		expect(bad.status).toBe(403);
	});
});

describe("validation and limits", () => {
	it("rejects bad bodies", async () => {
		expect((await create("not json")).status).toBe(400);
		expect((await create({ appId: "assemblysim" })).status).toBe(400);
		expect((await create({ appId: "Bad App!", payload: 1 })).status).toBe(400);
	});

	it("rejects payloads over the size limit", async () => {
		const big = "x".repeat(Number(env.MAX_PAYLOAD_BYTES) + 1);
		const res = await create({ appId: "assemblysim", payload: big });
		expect(res.status).toBe(413);
	});

	it("rate limits per IP", async () => {
		const ip = "10.9.9.9";
		const statuses: number[] = [];
		for (let i = 0; i < 25; i++) statuses.push((await create({ appId: "assemblysim", payload: i }, { ip })).status);
		expect(statuses).toContain(429);
		expect((await create({ appId: "assemblysim", payload: 1 })).status).toBe(201);
	});
});

describe("immutability", () => {
	it("has no update or delete endpoints", async () => {
		const { id } = await (await create({ appId: "assemblysim", payload: 1 })).json<{ id: string }>();
		for (const method of ["PUT", "DELETE", "PATCH"]) {
			const res = await exports.default.fetch(`${BASE}/api/get/${id}`, { method });
			expect(res.status).toBe(404);
		}
	});

	it("blocks UPDATE at the database level", async () => {
		const { id } = await (await create({ appId: "assemblysim", payload: 1 })).json<{ id: string }>();
		await expect(env.DB.prepare("UPDATE shares SET payload = '2' WHERE id = ?").bind(id).run()).rejects.toThrow(
			/immutable/,
		);
	});
});

describe("redirect (Mode B)", () => {
	it("redirects to the registered base URL with #s=<id>", async () => {
		const { id } = await (await create({ appId: "assemblysim", payload: 1 })).json<{ id: string }>();
		const res = await exports.default.fetch(`${BASE}/${id}`, { redirect: "manual" });
		expect(res.status).toBe(302);
		expect(res.headers.get("Location")).toBe(`https://erdemyuksel4.github.io/AssemblySim/#s=${id}`);
	});

	it("returns 404 for unknown ids", async () => {
		const res = await exports.default.fetch(`${BASE}/unknown1`, { redirect: "manual" });
		expect(res.status).toBe(404);
	});
});
