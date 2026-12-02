// Drop-in client for the shortlink service. Copy this file into a static site and set the two constants.
// The site's origin must be registered for APP_ID (see migrations/).

const SHARE_API = "https://shortlink.erdemyuksel04.workers.dev/api";
const APP_ID = "assemblysim";

/**
 * Stores `data` (any JSON value) and returns a link to the current page with #s=<id>.
 * Throws on network errors or a non-2xx response.
 */
export async function createShareLink(data) {
	const res = await fetch(`${SHARE_API}/create`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ appId: APP_ID, payload: data }),
	});
	if (!res.ok) {
		const { error } = await res.json().catch(() => ({ error: res.statusText }));
		throw new Error(`shortlink: ${error}`);
	}
	const { id } = await res.json();
	return `${location.origin}${location.pathname}#s=${id}`;
}

/**
 * If the page was opened with #s=<id>, fetches and returns the stored data; otherwise returns null.
 */
export async function readShareLink() {
	const match = location.hash.match(/^#s=([A-Za-z0-9_-]+)$/);
	if (!match) return null;
	const res = await fetch(`${SHARE_API}/get/${match[1]}`);
	if (!res.ok) return null;
	const { payload } = await res.json();
	return payload;
}
