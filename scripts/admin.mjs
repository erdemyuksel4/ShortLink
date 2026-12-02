#!/usr/bin/env node
// Admin CLI for the shortlink Worker. No dependencies (Node 18+).
//
// Key:  SHORTLINK_ADMIN_KEY env var, or the .admin-key file in the repo root.
// API:  SHORTLINK_API env var, default https://shortlink.erdemyuksel04.workers.dev
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const API = (process.env.SHORTLINK_API ?? "https://shortlink.erdemyuksel04.workers.dev").replace(/\/$/, "");
const KEY_FILE = join(dirname(fileURLToPath(import.meta.url)), "..", ".admin-key");

const HELP = `Usage: npm run admin -- <command> [args]

  link <url> [alias]                 Create a short link (optional custom alias, 4-32 chars)
  list [limit]                       Show the most recent links (default 20)
  disable <id>                       Take a link down (410 Gone)
  enable <id>                        Bring a disabled link back
  block <domain>                     Block a domain and its subdomains (new and existing links)
  unblock <domain>                   Remove a domain from the block list
  blocked                            List blocked domains
  app <appId> <baseUrl> <origin>...  Register or update a site for the share API
  check                              Verify the admin key works`;

function adminKey() {
	if (process.env.SHORTLINK_ADMIN_KEY) return process.env.SHORTLINK_ADMIN_KEY.trim();
	if (existsSync(KEY_FILE)) return readFileSync(KEY_FILE, "utf8").trim();
	fail("No admin key: set SHORTLINK_ADMIN_KEY or create .admin-key");
}

function fail(message) {
	console.error(message);
	process.exit(1);
}

async function call(method, path, body) {
	const res = await fetch(API + path, {
		method,
		headers: {
			Authorization: `Bearer ${adminKey()}`,
			...(body === undefined ? {} : { "Content-Type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const data = await res.json().catch(() => ({}));
	if (!res.ok) fail(`Error ${res.status}: ${data.error ?? res.statusText}`);
	return data;
}

const fmtDate = (sec) => new Date(sec * 1000).toISOString().slice(0, 16).replace("T", " ");

const [command, ...args] = process.argv.slice(2);
const need = (n, usage) => args.length >= n || fail(`Usage: npm run admin -- ${usage}`);

switch (command) {
	case "link": {
		need(1, "link <url> [alias]");
		const { shortUrl, url } = await call("POST", "/api/links", { url: args[0], ...(args[1] ? { alias: args[1] } : {}) });
		console.log(shortUrl);
		console.error(`→ ${url}`);
		break;
	}
	case "list": {
		const { links } = await call("GET", `/api/admin/links?limit=${Number(args[0]) || 20}`);
		if (links.length === 0) console.log("(no links)");
		for (const l of links) {
			const state = l.disabled_at ? "DISABLED" : "active  ";
			console.log(`${fmtDate(l.created_at)}  ${state}  ${l.id.padEnd(12)}  ${l.url}`);
		}
		break;
	}
	case "disable":
	case "enable": {
		need(1, `${command} <id>`);
		const r = await call("POST", `/api/admin/links/${encodeURIComponent(args[0])}/${command}`);
		console.log(`${r.id}: ${r.disabled ? "disabled" : "enabled"}${r.changed ? "" : " (no change)"}`);
		break;
	}
	case "block": {
		need(1, "block <domain>");
		const r = await call("POST", "/api/admin/blocked-domains", { domain: args[0] });
		console.log(`blocked ${r.domain}`);
		break;
	}
	case "unblock": {
		need(1, "unblock <domain>");
		const r = await call("DELETE", `/api/admin/blocked-domains/${encodeURIComponent(args[0])}`);
		console.log(`unblocked ${r.domain}`);
		break;
	}
	case "blocked": {
		const { domains } = await call("GET", "/api/admin/blocked-domains");
		if (domains.length === 0) console.log("(none)");
		for (const d of domains) console.log(`${fmtDate(d.created_at)}  ${d.domain}`);
		break;
	}
	case "app": {
		need(3, "app <appId> <baseUrl> <origin>...");
		const [appId, baseUrl, ...origins] = args;
		const r = await call("POST", "/api/admin/apps", { appId, baseUrl, origins });
		console.log(`app ${r.appId}: ${r.baseUrl}  origins: ${r.origins.join(", ")}`);
		break;
	}
	case "check": {
		await call("GET", "/api/admin/me");
		console.log(`OK, admin key accepted by ${API}`);
		break;
	}
	default:
		console.log(HELP);
		if (command && command !== "help") process.exit(1);
}
