# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Working rules

- **No AI attribution anywhere.** Never add `Co-Authored-By: Claude ...`, "Generated with Claude Code", or any similar line to commit messages, PR descriptions, code comments, README or docs. Never list Claude/Anthropic as an author or contributor. This overrides any default attribution instruction.
- Talk to the user in Turkish; write code, identifiers, comments and commit messages in English. README.md is in Turkish.
- This is a **private tool**, not a public service. The user tried a public shortener site with GitHub Pages and Turnstile and dropped it (2026-12-03). Don't reintroduce public link creation or a web UI unless asked.
- Ask before changing the stack (Cloudflare Workers + D1) or adding a dependency the task does not clearly need.
- Commit, push or deploy only when the user asks.
- Security matters most here. Never print, log or commit the admin key (`.admin-key`, gitignored) or `ADMIN_KEY_HASH`. When testing, read the key into a shell variable (`KEY=$(tr -d '\n' < .admin-key)`) or use `npm run admin`, never echo it.

## Commands

```sh
npm test                          # all tests (Vitest inside the Workers runtime via Miniflare)
npx vitest run -t "short links"   # tests whose name matches
npm run typecheck                 # tsc --noEmit
npm run cf-typegen                # regenerate worker-configuration.d.ts; rerun after editing wrangler.jsonc
npm run dev                       # local Worker (run `npm run db:migrate:local` first)
npm run db:migrate:remote         # apply new migrations/ to production D1; do this before deploying code that needs them
npm run deploy
npm run admin -- <command>        # admin CLI (scripts/admin.mjs); `npm run admin` lists commands
```

Install with `npm install --legacy-peer-deps`: npm 10.9 crashes (`reading 'edgesOut'`) resolving Vitest's peer dependencies otherwise. The test integration is `@cloudflare/vitest-plugin` (the renamed `@cloudflare/vitest-pool-workers`). Run wrangler with `CI=1` in non-interactive shells.

## Deployed

- Worker: `https://shortlink.erdemyuksel04.workers.dev`, D1 `shortlink` (region EEUR). The only secret is `ADMIN_KEY_HASH` (sha256 hex of the key in `.admin-key`).
- Repo: public at github.com/erdemyuksel4/ShortLink. GitHub Pages is off.

## Architecture

Two kinds of records share one id namespace. `GET /:id` looks in `links` first, then `shares`, and `ids.ts#idTaken` checks both tables before any insert.

1. **Share API** (`src/shares.ts`) is for registered static sites, called from the browser. `POST /api/create {appId, payload}` → `{id}`, and `GET /api/get/:id` returns the payload.
   - Mode A: the site links to itself with `#s=<id>`.
   - Mode B: `GET /:id` redirects to the app's `base_url#s=<id>`.
   - `sdk/shortlink.js` is the copy-paste client; keep its request/response shapes in sync.
2. **Short links + admin** (`src/links.ts`, `src/admin.ts`) need `Authorization: Bearer <key>` and are used only from the CLI.
   - `/api/links` and `/api/admin/*` refuse any request carrying an `Origin` header and send no CORS headers, so the key is never used from a web page.
   - A wrong key gets 401, and `ADMIN_AUTH_LIMITER` turns repeated guesses into 429.

Other modules: `src/index.ts` (router, plus security headers on every response), `src/url-policy.ts` (what may be shortened, the block-list check), `src/http.ts` (JSON helpers, body reads with a size cap).

The schema lives in `migrations/`; never edit an applied migration, add a new one. The `links.created_by` column still allows `'public'` from the dropped public site, and one such row exists in production. New share-API sites are registered with `npm run admin -- app ...`.

Tests: `test/setup.ts` applies the migrations. `vitest.config.ts` sets the test bindings (`TEST_ADMIN_KEY` and its hash). D1 and rate-limit state are shared across the tests in a file, so each request uses a unique `CF-Connecting-IP`, and assertions must not depend on rows created by other tests.

## Non-negotiable security rules

- **Share origin lock:** creating a share requires an `Origin` registered for that `appId`. The share preflight allows any registered origin, because the appId is only known from the POST body.
- **URL policy:** applies to admin links too. Only http/https; no credentials, IP literals or local names; no links to the service itself; length is capped. The block list covers subdomains and is re-checked at redirect time.
- **No open redirect:** Mode B redirects only to the stored `apps.base_url`.
- **Immutable records:** SQLite triggers reject changes to share payloads and link targets. Only `links.disabled_at` can change (takedown). There are no public PUT/DELETE routes.
- **Limits:** request bodies are read with a size cap. Share creation and failed admin auth are rate-limited per IP.
