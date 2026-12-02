# ShortLink

A link shortener and shared-state service on Cloudflare Workers + D1.

- **Site:** https://erdemyuksel4.github.io/ShortLink/
- **API:** https://shortlink.erdemyuksel04.workers.dev

## Features

- **Public shortener:** anyone can shorten http(s) links up to 2048 characters from the site, protected by Cloudflare Turnstile and per-IP rate limits.
- **Share API for static sites:** a site stores a JSON payload and links to itself with `#s=<id>`. See [`sdk/shortlink.js`](sdk/shortlink.js).
- **Admin:** an admin key allows custom aliases, longer links, taking links down and blocking domains.

## Abuse

Links to phishing, malware or spam are taken down. To report one, [open an issue](https://github.com/erdemyuksel4/ShortLink/issues).

## Development

```sh
npm install --legacy-peer-deps
npm test
npm run dev
```
