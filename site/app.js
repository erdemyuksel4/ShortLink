"use strict";

// All page text from the API is inserted with textContent, never as HTML.
(() => {
	const cfg = window.SHORTLINK_CONFIG;
	const $ = (id) => document.getElementById(id);
	const KEY_STORAGE = "shortlink-admin-key";

	const ERRORS = {
		invalid_url: "Geçerli bir link gir (https://... ile başlamalı).",
		url_too_long: "Link çok uzun.",
		unsupported_scheme: "Sadece http ve https linkleri kısaltılabilir.",
		credentials_in_url: "Kullanıcı adı/şifre içeren linkler kabul edilmiyor.",
		ip_address_not_allowed: "IP adresine giden linkler kabul edilmiyor.",
		local_address_not_allowed: "Yerel ağ adresleri kabul edilmiyor.",
		self_link: "Kısa linki tekrar kısaltamazsın.",
		domain_blocked: "Bu domain engellenmiş.",
		captcha_failed: "Doğrulama başarısız, tekrar dene.",
		rate_limited: "Çok fazla istek. Bir dakika sonra tekrar dene.",
		origin_not_allowed: "Bu istek kabul edilmedi.",
		alias_taken: "Bu kısa ad kullanımda.",
		invalid_alias: "Kısa ad 4–32 karakter olmalı: harf, rakam, - ve _.",
		invalid_domain: "Geçerli bir domain gir (ör. ornek.com).",
		unauthorized: "Anahtar geçersiz.",
	};
	const errorText = (code) => ERRORS[code] || "Bir hata oluştu, tekrar dene.";

	async function api(path, { method = "GET", body, key } = {}) {
		const headers = {};
		if (body !== undefined) headers["Content-Type"] = "application/json";
		if (key) headers.Authorization = `Bearer ${key}`;
		let res;
		try {
			res = await fetch(cfg.api + path, {
				method,
				headers,
				body: body === undefined ? undefined : JSON.stringify(body),
				credentials: "omit",
				referrerPolicy: "no-referrer",
			});
		} catch {
			return { ok: false, status: 0, data: { error: "network" } };
		}
		const data = await res.json().catch(() => ({}));
		return { ok: res.ok, status: res.status, data };
	}

	function show(el, text) {
		el.textContent = text;
		el.hidden = !text;
	}

	// ---------- view switching ----------
	function render() {
		const admin = location.hash === "#admin";
		$("public-view").hidden = admin;
		$("admin-view").hidden = !admin;
		$("mode-link").textContent = admin ? "Link kısalt" : "Yönetici";
		$("mode-link").href = admin ? "#" : "#admin";
		if (admin) initAdmin();
	}
	window.addEventListener("hashchange", render);

	// ---------- public shortener ----------
	let turnstileToken = "";
	let widgetId = null;
	$("max-len").textContent = String(cfg.publicMaxUrlLength);

	function renderTurnstile() {
		if (typeof window.turnstile?.render !== "function" || widgetId !== null) return;
		widgetId = window.turnstile.render("#turnstile-box", {
			sitekey: cfg.turnstileSiteKey,
			action: "shorten",
			callback: (t) => (turnstileToken = t),
			"expired-callback": () => (turnstileToken = ""),
			"error-callback": () => (turnstileToken = ""),
		});
	}
	// api.js is deferred after this file; poll briefly until it is ready.
	const waitTurnstile = setInterval(() => {
		if (typeof window.turnstile?.render === "function") {
			clearInterval(waitTurnstile);
			renderTurnstile();
		}
	}, 100);

	$("shorten-form").addEventListener("submit", async (e) => {
		e.preventDefault();
		const err = $("error");
		show(err, "");
		const url = $("url").value.trim();
		if (!url) return show(err, errorText("invalid_url"));
		if (url.length > cfg.publicMaxUrlLength) return show(err, errorText("url_too_long"));
		if (!turnstileToken) return show(err, "Lütfen önce doğrulamayı tamamla.");

		const btn = $("shorten-btn");
		btn.disabled = true;
		const { ok, data } = await api("/api/links", { method: "POST", body: { url, turnstileToken } });
		btn.disabled = false;
		// A token is single-use: always get a fresh one.
		turnstileToken = "";
		if (widgetId !== null) window.turnstile.reset(widgetId);

		if (!ok) return show(err, errorText(data.error));
		$("short-url").value = data.shortUrl;
		$("target").textContent = data.url;
		$("result").hidden = false;
		$("copy-btn").textContent = "Kopyala";
	});

	$("copy-btn").addEventListener("click", async () => {
		const value = $("short-url").value;
		try {
			await navigator.clipboard.writeText(value);
		} catch {
			$("short-url").select();
			document.execCommand("copy");
		}
		$("copy-btn").textContent = "Kopyalandı ✓";
	});

	// ---------- admin ----------
	const getKey = () => sessionStorage.getItem(KEY_STORAGE);
	let adminReady = false;
	let nextCursor = null;

	async function initAdmin() {
		const key = getKey();
		$("login-form").hidden = !!key;
		$("admin-panel").hidden = !key;
		if (key && !adminReady) {
			adminReady = true;
			await Promise.all([loadLinks(true), loadBlocked()]);
		}
	}

	function logout() {
		sessionStorage.removeItem(KEY_STORAGE);
		adminReady = false;
		$("links-body").replaceChildren();
		$("blocked-list").replaceChildren();
		initAdmin();
	}

	async function adminApi(path, opts = {}) {
		const r = await api(path, { ...opts, key: getKey() });
		if (r.status === 401) logout();
		return r;
	}

	$("login-form").addEventListener("submit", async (e) => {
		e.preventDefault();
		const key = $("admin-key").value.trim();
		show($("login-error"), "");
		const r = await api("/api/admin/me", { key });
		if (!r.ok) return show($("login-error"), errorText(r.data.error));
		$("admin-key").value = "";
		sessionStorage.setItem(KEY_STORAGE, key);
		initAdmin();
	});
	$("logout-btn").addEventListener("click", logout);

	$("admin-shorten-form").addEventListener("submit", async (e) => {
		e.preventDefault();
		const msg = $("admin-shorten-msg");
		const url = $("admin-url").value.trim();
		const alias = $("admin-alias").value.trim();
		const r = await adminApi("/api/links", { method: "POST", body: alias ? { url, alias } : { url } });
		msg.classList.toggle("error", !r.ok);
		if (!r.ok) return show(msg, errorText(r.data.error));
		show(msg, `Oluşturuldu: ${r.data.shortUrl}`);
		$("admin-url").value = "";
		$("admin-alias").value = "";
		loadLinks(true);
	});

	function formatDate(sec) {
		return new Date(sec * 1000).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" });
	}

	function linkRow(link) {
		const tr = document.createElement("tr");
		if (link.disabled_at) tr.className = "disabled";

		const idCell = document.createElement("td");
		const a = document.createElement("a");
		a.href = `${cfg.api}/${encodeURIComponent(link.id)}`;
		a.textContent = link.id;
		a.rel = "noopener noreferrer";
		a.target = "_blank";
		idCell.append(a);

		const urlCell = document.createElement("td");
		urlCell.className = "mono truncate";
		urlCell.textContent = link.url;
		urlCell.title = link.url;

		const byCell = document.createElement("td");
		byCell.textContent = link.created_by === "admin" ? "yönetici" : "herkes";

		const dateCell = document.createElement("td");
		dateCell.textContent = formatDate(link.created_at);

		const actionCell = document.createElement("td");
		const btn = document.createElement("button");
		btn.type = "button";
		btn.className = "secondary small";
		btn.textContent = link.disabled_at ? "Aç" : "Kapat";
		btn.addEventListener("click", async () => {
			const action = link.disabled_at ? "enable" : "disable";
			btn.disabled = true;
			const r = await adminApi(`/api/admin/links/${encodeURIComponent(link.id)}/${action}`, { method: "POST" });
			btn.disabled = false;
			if (!r.ok) return;
			link.disabled_at = action === "disable" ? Math.floor(Date.now() / 1000) : null;
			tr.replaceWith(linkRow(link));
		});
		actionCell.append(btn);

		tr.append(idCell, urlCell, byCell, dateCell, actionCell);
		return tr;
	}

	async function loadLinks(reset) {
		if (reset) nextCursor = null;
		const q = nextCursor ? `?limit=50&before=${nextCursor}` : "?limit=50";
		const r = await adminApi(`/api/admin/links${q}`);
		if (!r.ok) return;
		const rows = r.data.links.map(linkRow);
		if (reset) $("links-body").replaceChildren(...rows);
		else $("links-body").append(...rows);
		nextCursor = r.data.next;
		$("more-btn").hidden = !nextCursor;
	}
	$("refresh-btn").addEventListener("click", () => loadLinks(true));
	$("more-btn").addEventListener("click", () => loadLinks(false));

	async function loadBlocked() {
		const r = await adminApi("/api/admin/blocked-domains");
		if (!r.ok) return;
		$("blocked-list").replaceChildren(
			...r.data.domains.map(({ domain }) => {
				const li = document.createElement("li");
				const span = document.createElement("span");
				span.className = "mono";
				span.textContent = domain;
				const btn = document.createElement("button");
				btn.type = "button";
				btn.className = "secondary small";
				btn.textContent = "Kaldır";
				btn.addEventListener("click", async () => {
					const res = await adminApi(`/api/admin/blocked-domains/${encodeURIComponent(domain)}`, { method: "DELETE" });
					if (res.ok) loadBlocked();
				});
				li.append(span, btn);
				return li;
			}),
		);
	}

	$("block-form").addEventListener("submit", async (e) => {
		e.preventDefault();
		const domain = $("block-domain").value.trim();
		if (!domain) return;
		const r = await adminApi("/api/admin/blocked-domains", { method: "POST", body: { domain } });
		if (!r.ok) return alert(errorText(r.data.error));
		$("block-domain").value = "";
		loadBlocked();
	});

	render();
})();
