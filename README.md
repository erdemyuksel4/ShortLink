# ShortLink

Statik sitelerim için **kısa link + paylaşılan durum (state) servisi**. Cloudflare Workers ve D1 üzerinde çalışır.

Üç işi var:

1. **Paylaşım API'si:** Statik bir site (ör. AssemblySim) kullanıcının verisini (JSON) servise kaydeder ve 7 karakterlik bir kod alır. Paylaşılan link sitenin kendi adresi olur: `https://erdemyuksel4.github.io/AssemblySim/#s=x9k2m7a`
2. **Kısa link:** Yönetici anahtarıyla her linki kısaltabilirim, istersem `kampanya-2027` gibi özel bir adla: `https://shortlink.erdemyuksel04.workers.dev/kampanya-2027`
3. **Moderasyon:** Linkleri kapatıp açabilir, domain engelleyebilirim. Yeni siteleri paylaşım API'sine ben kaydederim.

Servis kişiseldir. Paylaşım API'sini yalnızca kayıtlı sitelerim kullanabilir, kısa link ve yönetim işleri de yönetici anahtarı ister.

| | |
|---|---|
| **API** | `https://shortlink.erdemyuksel04.workers.dev` |
| **Veritabanı** | Cloudflare D1 `shortlink` (bölge EEUR) |
| **Kayıtlı uygulamalar** | `assemblysim` → `https://erdemyuksel4.github.io/AssemblySim/` |

---

## İçindekiler

- [Nasıl çalışır](#nasıl-çalışır)
- [Bir siteye paylaşım özelliği eklemek](#bir-siteye-paylaşım-özelliği-eklemek)
- [Yönetici aracı (CLI)](#yönetici-aracı-cli)
- [API referansı](#api-referansı)
- [Güvenlik](#güvenlik)
- [Kurulum ve deploy](#kurulum-ve-deploy)
- [Geliştirme](#geliştirme)
- [Proje yapısı](#proje-yapısı)

---

## Nasıl çalışır

### Paylaşım: Mod A (önerilen, link sitenin kendi domain'inde)

```
Kullanıcı "Paylaş"a basar
  → site:   POST /api/create {appId, payload}        → servis: {id: "x9k2m7a"}
  → site linki kurar: https://site/yol/#s=x9k2m7a

Başkası linki açar
  → site #s=x9k2m7a'yı görür
  → site:   GET /api/get/x9k2m7a                     → servis: {payload}
  → site veriyi yükler
```

Servisin adresi paylaşılan linkte hiç görünmez.

### Paylaşım: Mod B (servisin kısa linki)

`https://shortlink.erdemyuksel04.workers.dev/x9k2m7a` adresi, kaydın ait olduğu uygulamanın **kayıtlı** adresine yönlendirir (`302`): `https://erdemyuksel4.github.io/AssemblySim/#s=x9k2m7a`. Site bundan sonra Mod A'daki gibi çalışır.

### Kısa link

`GET /<kod>` önce kısa linklere bakar ve hedefe `302` ile yönlendirir. Kod orada yoksa paylaşım kayıtlarına bakar (Mod B). İki tür aynı kod alanını kullanır, yani bir kod ikisinde birden olamaz.

### Veri modeli

| Tablo | İçerik |
|---|---|
| `apps` | Kayıtlı siteler: `app_id`, `base_url` (Mod B'nin yönlendireceği adres) |
| `app_origins` | Her uygulama için izinli origin'ler (`https://erdemyuksel4.github.io` gibi) |
| `shares` | Paylaşımlar: `id`, `app_id`, `payload` (JSON metni), `created_at` |
| `links` | Kısa linkler: `id`, `url`, `created_at`, `disabled_at` (kapatıldıysa) |
| `blocked_domains` | Engelli domain'ler (alt domain'ler dahil) |

Kayıtlar **değişmez**. Bir paylaşımın içeriği ya da bir linkin hedefi bir kez yazıldıktan sonra veritabanı seviyesinde değiştirilemez (SQLite trigger'ı). Bir link sadece kapatılıp açılabilir.

---

## Bir siteye paylaşım özelliği eklemek

**1. Siteyi kaydet** (bir kere):

```sh
npm run admin -- app proje2 https://erdemyuksel4.github.io/Proje2/ https://erdemyuksel4.github.io
#                    appId  baseUrl (Mod B hedefi)                origin(ler)
```

Origin, tarayıcının gönderdiği haliyle yazılır: `https://host[:port]`, sonda `/` olmadan. Tüm `*.github.io/...` projelerimin origin'i aynıdır: `https://erdemyuksel4.github.io`.

**2. SDK'yı kopyala.** [`sdk/shortlink.js`](sdk/shortlink.js) dosyasını siteye koy ve içindeki `APP_ID` değerini değiştir.

**3. Kullan:**

```js
import { createShareLink, readShareLink } from "./shortlink.js";

// Paylaş butonu
shareButton.onclick = async () => {
  const link = await createShareLink(getProjectState()); // her JSON değeri olur
  await navigator.clipboard.writeText(link);             // https://site/yol/#s=x9k2m7a
};

// Sayfa açılışı
const shared = await readShareLink(); // #s=... yoksa veya bulunamazsa null
if (shared) loadProjectState(shared);
```

Sınırlar:
- Payload JSON'a çevrilmiş haliyle en fazla **128 KB** olabilir. Daha büyük veriyi göndermeden önce sıkıştır (ör. `lz-string`) ve string olarak gönder.
- IP başına dakikada **20** paylaşım oluşturulabilir.

---

## Yönetici aracı (CLI)

Bütün yönetim işleri `npm run admin` ile yapılır. Araç anahtarı sırayla şuralarda arar:

1. `SHORTLINK_ADMIN_KEY` ortam değişkeni
2. Repo kökündeki `.admin-key` dosyası (git'e girmez)

```sh
npm run admin -- check                               # anahtar çalışıyor mu
npm run admin -- link https://cok-uzun-bir-adres.com/...         # rastgele kodla kısa link
npm run admin -- link https://ornek.com/kampanya kampanya-2027   # özel adla kısa link
npm run admin -- list 50                             # son 50 link
npm run admin -- disable kampanya-2027               # linki kapat (410 Gone)
npm run admin -- enable kampanya-2027                # tekrar aç
npm run admin -- block kotu-site.com                 # domain'i ve alt domain'lerini engelle
npm run admin -- unblock kotu-site.com
npm run admin -- blocked                             # engelli domain listesi
npm run admin -- app <appId> <baseUrl> <origin>...   # paylaşım API'sine site kaydet/güncelle
```

Başka bir sunucuya bağlanmak için `SHORTLINK_API` değişkenini ayarla (ör. yerelde `http://localhost:8787`).

> **Anahtarı kaybedersen:** Yeni bir anahtar üretip hash'ini Worker'a yükle ([Kurulum, 4. adım](#kurulum-ve-deploy)). Eski anahtar o anda geçersiz olur.

---

## API referansı

Bütün yanıtlar JSON döner. Hatalar `{"error": "<kod>"}` biçimindedir.

### Paylaşım (kayıtlı siteler için, tarayıcıdan)

| İstek | Yanıt |
|---|---|
| `POST /api/create`, gövde `{"appId": "assemblysim", "payload": <JSON>}` | `201 {"id": "x9k2m7a"}` |
| `GET /api/get/:id` | `200 {"appId", "createdAt", "payload"}`, `Cache-Control: immutable` |
| `GET /:id` | `302` → `<base_url>#s=<id>` |

Hata kodları: `origin_required`, `origin_not_allowed` (403) · `invalid_app_id`, `missing_payload`, `invalid_json`, `invalid_body` (400) · `payload_too_large` (413) · `rate_limited` (429) · `not_found` (404).

### Kısa link ve yönetim (sadece CLI veya sunucudan; `Authorization: Bearer <anahtar>`)

| İstek | Yanıt |
|---|---|
| `POST /api/links`, gövde `{"url": "...", "alias"?: "..."}` | `201 {"id", "shortUrl", "url"}` |
| `GET /:id` | `302` → hedef · `410` kapatılmış ya da engelli · `404` |
| `GET /api/admin/me` | `200 {"admin": true}` |
| `GET /api/admin/links?limit=50&before=<cursor>` | `{"links": [...], "next": <cursor\|null>}` |
| `POST /api/admin/links/:id/disable` · `/enable` | `{"id", "disabled", "changed"}` |
| `GET /api/admin/blocked-domains` | `{"domains": [...]}` |
| `POST /api/admin/blocked-domains`, gövde `{"domain"}` | `201 {"domain"}` |
| `DELETE /api/admin/blocked-domains/:domain` | `{"domain", "blocked": false}` |
| `POST /api/admin/apps`, gövde `{"appId", "baseUrl", "origins": [...]}` | `201` |

Hata kodları: `unauthorized` (401) · `origin_not_allowed` (403, tarayıcıdan gelen istek) · `rate_limited` (429, art arda yanlış anahtar) · `invalid_url`, `url_too_long`, `unsupported_scheme`, `credentials_in_url`, `ip_address_not_allowed`, `local_address_not_allowed`, `self_link`, `domain_blocked`, `invalid_alias` (400) · `alias_taken` (409).

---

## Güvenlik

- **Origin kilidi:** Paylaşım oluşturmak için isteğin `Origin`'i o `appId` için kayıtlı olmalı. `GET /api/get` için CORS izni sadece kaydın kendi uygulamasının origin'lerine verilir.
- **Yönetici anahtarı:**
  - 256 bit rastgele bir değerdir. Worker'da düz hali değil, sadece SHA-256 hash'i (`ADMIN_KEY_HASH` secret) durur.
  - Karşılaştırma sabit zamanlıdır.
  - Yanlış anahtar denemeleri IP başına dakikada 5 ile sınırlıdır.
  - Yönetim uçları tarayıcıdan gelen istekleri (`Origin` başlığı taşıyan her istek) reddeder, CORS izni de vermez. Anahtar bu yüzden hiçbir web sayfasına girilmez.
- **URL politikası:** Sadece `http` ve `https` kabul edilir. Şunlar reddedilir:
  - Kullanıcı adı veya şifre içeren URL'ler
  - IP adresleri (`2130706433`, `0x7f.1` gibi gizli biçimleri dahil)
  - `localhost`, `.local`, `.internal` gibi yerel adresler
  - Servisin kendisine dönen linkler
  - 8192 karakterden uzun URL'ler
- **Açık yönlendirme yok:** Mod B yalnızca veritabanındaki `base_url`'e yönlendirir, istekten gelen bir adrese asla.
- **Değişmezlik:** Paylaşımlar ve link hedefleri trigger ile korunur. Herkese açık PUT/DELETE ucu yoktur.
- **Sınırlar:**
  - İstek gövdesi okunurken boyut sınırı uygulanır.
  - Paylaşım oluşturma IP başına dakikada 20 ile sınırlıdır.
- **Engelleme:** Bir domain engellenince alt domain'leri de engellenir. Ona giden eski linkler de bir sonraki tıklamada `410` döner.
- **Yanıt başlıkları:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`. Kısa link yönlendirmeleri 5 dakika önbelleğe alınır, böylece kapatma işlemi hızlı etki eder.

---

## Kurulum ve deploy

Gerekenler: Node 18+ ve bir Cloudflare hesabı (ücretsiz plan yeterli).

```sh
# 1. Bağımlılıklar (npm 10.9'daki peer-dependency hatası yüzünden bayrak gerekli)
npm install --legacy-peer-deps

# 2. Cloudflare girişi
npx wrangler login

# 3. Veritabanı (yeni kurulumda: çıkan database_id'yi wrangler.jsonc'ye yaz)
npx wrangler d1 create shortlink
npm run db:migrate:remote

# 4. Yönetici anahtarı: .admin-key'e yazılır, Worker'a sadece hash'i yüklenir
node -e "require('fs').writeFileSync('.admin-key', require('crypto').randomBytes(32).toString('base64url'))"
node -e "process.stdout.write(require('crypto').createHash('sha256').update(require('fs').readFileSync('.admin-key','utf8').trim()).digest('hex'))" | npx wrangler secret put ADMIN_KEY_HASH

# 5. Deploy
npm run deploy
npm run admin -- check
```

Şemayı değiştirmek için `migrations/` klasörüne yeni bir dosya ekle (`0004_....sql`). Uygulanmış bir migration'ı asla düzenleme. Yeni migration'ı **kodu deploy etmeden önce** uygula (`npm run db:migrate:remote`).

---

## Geliştirme

```sh
npm test                          # tüm testler (Vitest, Workers runtime'ı içinde, Miniflare ile)
npx vitest run -t "short links"   # adı eşleşen testler
npm run typecheck                 # tsc --noEmit
npm run cf-typegen                # wrangler.jsonc değişince binding tiplerini yeniden üret
npm run db:migrate:local          # yerel D1'e migration uygula
npm run dev                       # yerel Worker: http://localhost:8787
```

Yerelde yönetici aracını kullanmak için anahtarın hash'ini `.dev.vars` dosyasına `ADMIN_KEY_HASH=<hash>` olarak koy (dosya git'e girmez), sonra:

```powershell
$env:SHORTLINK_API = "http://localhost:8787"; npm run admin -- check   # PowerShell
```

```sh
SHORTLINK_API=http://localhost:8787 npm run admin -- check            # bash
```

---

## Proje yapısı

```
src/
  index.ts        Router; her yanıta güvenlik başlıklarını ekler
  shares.ts       Paylaşım API'si: /api/create, /api/get/:id, Mod B hedefi
  links.ts        Kısa link oluşturma ve GET /:id yönlendirmesi
  admin.ts        Anahtar doğrulama ve /api/admin/* uçları
  url-policy.ts   Hangi URL'ler kısaltılabilir, engel listesi kontrolü
  ids.ts          Kod üretimi; iki tablonun ortak kod alanı
  http.ts         JSON yanıtları, CORS, boyut sınırlı gövde okuma
migrations/       D1 şeması ve kayıtlı uygulamalar
sdk/shortlink.js  Statik sitelere kopyalanan istemci
scripts/admin.mjs Yönetici CLI'ı
test/             Vitest testleri
wrangler.jsonc    Worker ayarları: D1, hız limitleri, değişkenler
```
