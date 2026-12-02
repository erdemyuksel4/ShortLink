export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { ...headers, "Content-Type": "application/json" },
	});
}

export function text(body: string, status: number): Response {
	return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export function corsHeaders(origin: string): Record<string, string> {
	return { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
}

export function clientIp(request: Request): string {
	return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

// Reads the body as text, or returns null once it exceeds maxBytes.
export async function readTextCapped(request: Request, maxBytes: number): Promise<string | null> {
	const declared = Number(request.headers.get("Content-Length"));
	if (declared > maxBytes) return null;
	if (!request.body) return "";
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	const all = new Uint8Array(total);
	let offset = 0;
	for (const c of chunks) {
		all.set(c, offset);
		offset += c.byteLength;
	}
	return new TextDecoder().decode(all);
}

export type JsonBody = { ok: true; body: Record<string, unknown> } | { ok: false; res: Response };

// Reads a size-capped JSON object body.
export async function readJsonObject(request: Request, maxBytes: number): Promise<JsonBody> {
	const raw = await readTextCapped(request, maxBytes);
	if (raw === null) return { ok: false, res: json({ error: "payload_too_large" }, 413) };
	let body: unknown;
	try {
		body = JSON.parse(raw);
	} catch {
		return { ok: false, res: json({ error: "invalid_json" }, 400) };
	}
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		return { ok: false, res: json({ error: "invalid_body" }, 400) };
	}
	return { ok: true, body: body as Record<string, unknown> };
}
