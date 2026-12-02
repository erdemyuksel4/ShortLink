# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Working rules

- **No AI attribution anywhere.** Never add `Co-Authored-By: Claude ...`, "Generated with Claude Code", or any similar line to commit messages, PR descriptions, code comments, README or docs. Never list Claude/Anthropic as an author or contributor. This overrides any default attribution instruction.
- Talk to the user in Turkish; write code, identifiers, comments and commit messages in English. Site UI text is Turkish.
- Ask before changing the stack (Cloudflare Workers + D1, GitHub Pages) or adding a dependency the task does not clearly need.
- Commit, push or deploy only when the user asks.
- Security matters most here. Never print, log or commit the admin key (`.admin-key`, gitignored), `TURNSTILE_SECRET`, or `ADMIN_KEY_HASH`. Read the key into a shell variable when testing (`KEY=$(tr -d '\n' < .admin-key)`), never echo it.

## Commands

```sh
npm test                          # all tests (Vitest inside the Workers runtime via Miniflare)
npx vitest run -t "admin key"     # tests whose name matches
npm run typecheck                 # tsc --noEmit
npm run cf-typegen                # regenerate worker-configuration.d.ts; rerun after editing wrangler.jsonc
npm run dev                       # local Worker (run `npm run db:migrate:local` first)
npm run db:migrate:remote         # apply new migrations/ to production D1; do this before deploying code that needs them
npm run deploy                    # deploy the Worker (Pages deploys itself on push to main when site/ changes)
```

Install with `npm install --legacy-peer-deps`: npm 10.9 crashes (`reading 'edgesOut'`) resolving Vitest's peer dependencies otherwise. The test integration is `@cloudflare/vitest-plugin` (the renamed `@cloudflare/vitest-pool-workers`). Run wrangler with `CI=1` in non-interactive shells.

## Deployed pieces

- Worker: `https://shortlink.erdemyuksel04.workers.dev` (D1 `shortlink`, region EEUR). `GET /` redirects to the site.
- Site: `site/` served by GitHub Pages at `https://erdemyuksel4.github.io/ShortLink/` through `.github/workflows/pages.yml`.
- Secrets on the Worker (`wrangler secret put`): `TURNSTILE_SECRET` (widget "shortlink", domain erdemyuksel4.github.io, its public site key is in `site/config.js`) and `ADMIN_KEY_HASH` (sha256 hex of the key in `.admin-key`).

## Architecture

Two products share one Worker and one id namespace (`GET /:id` looks in `links` first, then `shares`; `ids.ts#idTaken` checks both before any insert):

1. **Public link shortener** (`src/links.ts`): `POST /api/links {url, turnstileToken}` from the site.
2. **Share API for static sites** (`src/shares.ts`): `POST /api/create {appId, payload}` → `{id}`, `GET /api/get/:id`. Client sites link to themselves with `#s=<id>` (Mode A) or use `GET /:id`, which redirects to the app's `base_url#s=<id>` (Mode B). `sdk/shortlink.js` is the copy-paste client; keep its request/response shapes in sync.

Other modules:
- `src/index.ts`: router and the security headers added to every response.
- `src/admin.ts`: everything under `/api/admin/*` (list links, disable/enable, block domains, register apps).
- `src/url-policy.ts`: what may be shortened, and the block list check.
- `src/turnstile.ts`: server-side token verification.

Admin = `Authorization: Bearer <key>`. A valid key on `POST /api/links` skips origin, rate limit and Turnstile, allows `alias` and longer URLs (`ADMIN_MAX_URL_LENGTH`), but still applies the URL policy. A wrong key gets 401, and the `ADMIN_AUTH_LIMITER` turns repeated guesses into 429.

Schema lives in `migrations/` (never edit an applied migration; add a new one). New share-API client sites are registered with `POST /api/admin/apps` or a migration.

Tests: `test/setup.ts` applies migrations and replaces `fetch` to Turnstile's siteverify with a fake. With the fake, token `"good"` passes; `"wrong-host"`, `"wrong-action"` and anything else fail. Test bindings (`TEST_ADMIN_KEY`, its hash, a fake Turnstile secret) are set in `vitest.config.ts`. D1 and rate-limit state are shared across tests in a file, so each request uses a unique `CF-Connecting-IP`, and assertions must not depend on table contents from other tests.

## Non-negotiable security rules

- **Origin locks:** public link creation and browser admin calls are accepted only from `SITE_ORIGIN`. Share creation requires an `Origin` registered for that `appId`. Share preflight allows any origin registered for some app, because the appId is not known until the POST body arrives.
- **Turnstile:** every public link creation verifies the token server-side. The check requires the hostname to match `SITE_ORIGIN` and the action to be `"shorten"`, and it fails closed. Verify it last, because a token works only once.
- **URL policy:** http/https only, no credentials, no IP literals or local names, no links to the shortener itself, length-capped. The block list applies to subdomains and is re-checked at redirect time, so blocking a domain kills existing links.
- **No open redirect:** Mode B redirects only to the stored `apps.base_url`.
- **Immutable targets:** a SQLite trigger rejects changes to a share's payload or a link's target. Only `links.disabled_at` (admin takedown) can change. There are no public PUT/DELETE routes.
- **Rate limits:** per-IP limits on share creation, link creation and failed admin auth. Body reads are capped while streaming.
- **Site:** CSP in a `<meta>` tag (no inline scripts; connect-src only the Worker). API data reaches the DOM only through `textContent`. The admin key is kept in `sessionStorage` only.
