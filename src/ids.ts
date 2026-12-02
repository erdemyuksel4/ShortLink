const ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
const ID_LENGTH = 7;
const MAX_ID_ATTEMPTS = 5;

/** Any id or alias that can appear in a URL path segment. */
export const ID_PATTERN = /^[A-Za-z0-9_-]{4,32}$/;
/** Words that can never be used as an admin alias. */
export const RESERVED_IDS = new Set(["api", "admin"]);

export function newId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(ID_LENGTH));
	let id = "";
	for (const b of bytes) id += ID_ALPHABET[b & 63];
	return id;
}

/** `shares` and `links` share one id namespace, because GET /:id looks in both. */
export async function idTaken(env: Env, id: string): Promise<boolean> {
	const row = await env.DB.prepare(
		"SELECT 1 FROM links WHERE id = ?1 UNION ALL SELECT 1 FROM shares WHERE id = ?1 LIMIT 1",
	)
		.bind(id)
		.first();
	return row !== null;
}

/** Runs `insert` with fresh random ids until one is free. */
export async function insertWithNewId(env: Env, insert: (id: string) => Promise<unknown>): Promise<string> {
	for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt++) {
		const id = newId();
		if (await idTaken(env, id)) continue;
		try {
			await insert(id);
			return id;
		} catch (err) {
			if (!String(err).includes("UNIQUE")) throw err;
		}
	}
	throw new Error("could not allocate a unique id");
}
