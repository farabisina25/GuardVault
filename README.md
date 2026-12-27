# GuardVault

**Multi-tenant API Gateway kontrol düzlemi:** kimlik & RBAC, API key yaşam döngüsü (rotation + grace period),
rate limiting ve hash zincirli, değiştirilemez (append-only) denetim izi.

| Katman | Teknoloji |
|---|---|
| API | Node.js 22 · Express 5 · TypeScript (strict) · zod 4 · pino · jose · argon2 |
| Web | Next.js 16 App Router · React 19 · RSC korumalı sayfalar · nonce tabanlı CSP |
| Veri | PostgreSQL 17 · SQL migration'lar · trigger'lar · CTE + window functions |
| Ortam | Docker Compose (db → migrate → api → web, healthcheck'li) |
| Test | Vitest + Supertest · PGlite (WASM Postgres 17) ile gerçek SQL semantiği, Docker'sız |

![Dashboard](docs/screenshots/gv-dashboard.png)

---

## Hızlı başlangıç

```bash
cp .env.example .env          # production'da secret'ları değiştirin
docker compose up --build
```

- Panel: http://localhost:3000 — demo hesapları `owner@`, `admin@`, `auditor@`, `viewer@acme.test`, parola `GuardVault!2026`
- API dokümantasyonu: http://localhost:4000/docs · OpenAPI 3.1: http://localhost:4000/openapi.json
- Sağlık: `/healthz` (liveness) · `/readyz` (DB'ye ping)

Seed, 48 saate yayılmış ~2.000 olay ve 5 saat önce tek bir IP'den gelen 150 başarısız giriş denemesi üretir;
dashboard bu zirveyi anomali olarak işaretler.

**Docker olmadan geliştirme:** PostgreSQL 17 çalıştırın, `.env` içindeki `DATABASE_URL`'i ayarlayın, ardından:

```bash
cd api && npm ci && npm run db:seed && npm run dev    # :4000
cd web && npm ci && npm run dev                       # :3000
cd api && npm test                                    # Postgres gerekmez (PGlite)
```

---

## Mimari

```mermaid
flowchart LR
  B[Tarayıcı] -- "HttpOnly session cookie + X-CSRF-Token" --> W["Next.js 16<br/>RSC + /api/v1 rewrite proxy"]
  W -- "RSC: cookie sunucu tarafında iletilir" --> A["Express 5 API"]
  W -- "/api/v1/* (same-origin proxy)" --> A
  C["API istemcileri / CI"] -- "Bearer JWT · X-API-Key" --> A
  A -- "parametreli SQL · transaction · FOR UPDATE" --> P[("PostgreSQL 17<br/>append-only audit_logs")]
```

**İstek hattı:** `pino-http (requestId, traceId)` → `helmet (CSP)` → `CORS allowlist` → `json(100kb)` →
`authenticate (cookie | JWT | API key)` → `CSRF (yalnız cookie)` → `tenant bazlı write rate limit` → `requirePermission` →
controller → service (transaction + aynı transaction'da audit kaydı) → repository (parametreli SQL) → `RFC 9457 error handler`.

**Katmanlar:** `routes → controllers → services → repositories`. Controller HTTP'yi (parse, status, header, cookie),
service iş kurallarını ve transaction sınırlarını, repository yalnızca SQL'i bilir. Tasarım kararları: [docs/adr.md](docs/adr.md).

### Veri modeli (3NF)

```mermaid
erDiagram
  tenants ||--o{ users : has
  tenants ||--o{ api_keys : owns
  tenants ||--o{ audit_logs : "append-only"
  roles ||--o{ role_permissions : grants
  permissions ||--o{ role_permissions : ""
  roles ||--o{ users : assigned
  roles ||--o{ api_keys : scoped
  users ||--o{ sessions : "portal"
  users ||--o{ refresh_tokens : "token families"
```

İstenen 7 tabloya ek olarak `role_permissions` (M:N ilişkiyi normalize etmek için) ve `sessions` (panel oturumları)
eklendi. `sessions` ve `refresh_tokens` bilinçli olarak `tenant_id` taşımaz: tenant `user_id` üzerinden türetilebilir
ve bu kolon geçişli bağımlılık olurdu. `(tenant_id, id)` üzerindeki bileşik FK'ler, tenant'lar arası referansı DB seviyesinde imkânsız kılar.

---

## Gereksinim → uygulama haritası

| Gereksinim | Nerede |
|---|---|
| Versiyonlu REST, `201 + Location`, `204`, `400/401/403/404/409/422/429` | `api/src/modules/*/*.controller.ts`, `lib/errors.ts` |
| Keyset pagination `(created_at, id)`, offset yok | `modules/audit/audit.repository.ts#findPage`, `lib/cursor.ts` |
| Streaming NDJSON export (backpressure + istemci kopması) | `modules/audit/audit.controller.ts#exportNdjson` |
| Cookie session `HttpOnly; Secure; SameSite=Lax` | `modules/auth/auth.controller.ts#login` |
| Access token + refresh **rotation + reuse detection** | `modules/auth/auth.service.ts#refreshTokens` |
| RBAC + tenant izolasyonu (başka tenant → `404`) | `middleware/authorize.ts`, tüm repository'lerde `tenant_id = $1` |
| argon2id parola, API key `prefix + sha256` | `auth.service.ts#hashPassword`, `api-keys.service.ts` |
| CORS allowlist, CSRF (Origin + HMAC double-submit), CSP | `app.ts`, `middleware/csrf.ts`, `web/src/proxy.ts` |
| Env doğrulama (fail-fast, prod'da placeholder secret reddi) | `config/env.ts` |
| Rate limit + `Retry-After` (auth: IP+tenant, write: tenant) | `middleware/rate-limit.ts` |
| RFC 9457 Problem Details, stack trace sızmaz | `middleware/error-handler.ts` |
| pino JSON log (`timestamp, level, requestId, traceId, tenantId, userId, durationMs`) | `lib/logger.ts` |
| zod → OpenAPI 3.1 (`/docs`, `/openapi.json`) | `openapi.ts` |
| Transaction + `SELECT … FOR UPDATE` (key rotation, son owner, refresh) | `api-keys.service.ts#rotateKey`, `users.service.ts#updateUser` |
| Append-only trigger + hash zinciri | `db/migrations/003_audit_logs.sql` |
| CTE + `ROW_NUMBER()` + `COUNT(*) FILTER` + `LAG()` + rolling `stddev` | `audit.repository.ts#topSuspiciousActors / hourlyTimeline / verifyChain` |

---

## API örnekleri

```bash
# API istemcisi: token al
curl -s localhost:4000/api/v1/auth/token -H 'content-type: application/json' \
  -d '{"tenantSlug":"acme","email":"auditor@acme.test","password":"GuardVault!2026"}'

# Cursor pagination: page.nextCursor değerini bir sonraki isteğe taşıyın
curl -s "localhost:4000/api/v1/audit-logs?limit=50&outcome=failure" -H "authorization: Bearer $ACCESS"
curl -s "localhost:4000/api/v1/audit-logs?limit=50&outcome=failure&cursor=$NEXT" -H "authorization: Bearer $ACCESS"

# Streaming export (NDJSON, eskiden yeniye)
curl -N "localhost:4000/api/v1/audit-logs/export?action=auth.login" -H "authorization: Bearer $ACCESS" > export.ndjson

# Anomali özeti ve hash zinciri doğrulaması
curl -s "localhost:4000/api/v1/audit-logs/summary?hours=24" -H "authorization: Bearer $ACCESS"
curl -s  localhost:4000/api/v1/audit-logs/verify            -H "authorization: Bearer $ACCESS"

# Refresh rotation — aynı refresh token'ı ikinci kez kullanmak tüm aileyi iptal eder
curl -s localhost:4000/api/v1/auth/token/refresh -H 'content-type: application/json' -d "{\"refreshToken\":\"$REFRESH\"}"
```

Hata yanıtı örneği (`application/problem+json`):

```json
{
  "type": "https://guardvault.dev/problems/forbidden",
  "title": "Forbidden",
  "status": 403,
  "detail": "Missing permission: user:write",
  "instance": "/api/v1/users",
  "requestId": "dc51a76d-5d0b-45a7-aeea-a51e8977d532"
}
```

---

## Testler

`cd api && npm test`: 5 dosyada 40 integration testi. Testler gerçek Postgres semantiğiyle çalışır
(trigger, `FOR UPDATE`, window function) ve Docker gerektirmez.

| Dosya | Kanıtladığı |
|---|---|
| `auth.test.ts` | Cookie bayrakları, genel 401 (kullanıcı keşfi yok), login CSRF, CSRF token zorunluluğu, logout'un sunucu tarafı iptali, refresh rotation + **reuse detection**, CORS allowlist, OpenAPI |
| `rbac.test.ts` | Rol matrisi, `authz.denied` audit kaydı, rütbe üstü rol verememe, son owner koruması (`409`), devre dışı bırakılan kullanıcının anında düşmesi, **tenant izolasyonu (404)**, **eşzamanlı rotation → tam olarak bir 201 + bir 409**, DB seviyesinde UPDATE/DELETE/TRUNCATE reddi, **hash zinciriyle tamper tespiti** |
| `audit-logs.test.ts` | Aynı `created_at`'e sahip 25 kayıtta sayfalama (yalnızca `id` tie-breaker), sayfalar arası yeni kayıt eklenirken kararlılık, bozuk cursor `400`, NDJSON stream, anomali tespiti |
| `rate-limit.test.ts` | IP+tenant bazlı auth limiti, `429 + Retry-After + RateLimit-Policy`, tenant bazlı write limiti |
| `seed.test.ts` | Demo seed'in idempotent olması, zincirin geçerliliği, brute-force zirvesinin yakalanması |

---

## Bilinen sınırlar / sonraki adımlar

- Rate limit store'u bellek içi (tek instance). Yatay ölçekte `rate-limit-redis` ile aynı arayüz kullanılır.
- JWT stateless olduğu için rol değişikliği access token'a en fazla 10 dk gecikmeyle yansır. Session ve refresh token ise anında iptal edilir.
- Defense-in-depth: Postgres Row-Level Security (`SET LOCAL app.tenant_id`) ve uygulama DB rolüne `audit_logs` üzerinde yalnızca `INSERT, SELECT` yetkisi.
- `/verify` zinciri baştan doğrular (O(n)). Büyük hacimde periyodik checkpoint hash'leri saklanmalı.
- Paneldeki export butonu ilerleme göstermek için stream'i bellekte toplar; çok büyük export'lar için doğrudan `curl -N` / indirme bağlantısı kullanılmalı.

---

## CV / mülakat özeti

**EN (CV bullet'ları)**
- Built **GuardVault**, a multi-tenant IAM & audit control plane (Express 5/TypeScript, Next.js 16 RSC, PostgreSQL 17) with RBAC, tenant isolation enforced in every query and via composite foreign keys, and RFC 9457 error contracts.
- Implemented **refresh-token rotation with reuse detection** (row-locked token families) plus HttpOnly cookie sessions protected by Origin checks and HMAC-bound CSRF tokens.
- Designed an **append-only, hash-chained audit log** (Postgres triggers + per-tenant advisory locks) with tamper verification via window functions; **keyset pagination** with microsecond-safe cursors and backpressure-aware **NDJSON streaming export**.
- Made **API key rotation** and "last owner" invariants race-free with `SELECT … FOR UPDATE`, and proved it with concurrent integration tests (40 tests on in-process WASM Postgres, no Docker in CI).
- Built SQL anomaly detection (CTEs, `ROW_NUMBER`, `COUNT(*) FILTER`, rolling 24h baseline + 3σ) for brute-force spikes; added structured pino logging with W3C trace propagation and OpenAPI 3.1 generated from zod schemas.

**Mülakatta anlatılacak 5 karar**
1. *Neden offset değil keyset?* O(1) derinlik maliyeti, yazma altında kararlılık ve `LIMIT n+1` ile ek `COUNT` olmadan `hasMore`. Ayrıca JS `Date`'in mikro-saniyeyi kesmesi cursor'ı bozar; bu yüzden zaman damgası SQL'de metin olarak üretilir.
2. *Reuse detection neden transaction'ı commit edip sonra 401 dönüyor?* Exception fırlatmak aile iptalini geri alırdı.
3. *Neden başka tenant'ın kaynağına 404?* 403, kaynağın varlığını sızdırır.
4. *Token'lar için neden SHA-256, parolalar için argon2id?* 256-bit rastgele secret'ta brute-force anlamsızdır; O(1) indeksli lookup gerekir. Parolalar düşük entropilidir.
5. *Append-only neden yalnızca trigger değil?* Trigger'lar superuser tarafından kapatılabilir; hash zinciri bunu tespit edilebilir kılar (testte gösteriliyor).
