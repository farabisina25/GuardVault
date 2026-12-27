# GuardVault — Architecture Decision Records (özet)

## Klasör yapısı

```
GuardVault/
├── docker-compose.yml          # db (Postgres 17) → migrate (one-shot) → api → web, healthcheck'li
├── .env.example
├── docs/adr.md                 # bu dosya
├── api/                        # Express 5 + TypeScript
│   ├── db/
│   │   ├── migrations/*.sql    # sıralı, idempotent olmayan, tek seferlik SQL migration'lar
│   │   └── seeds/*.sql         # demo tenant/kullanıcı/audit verisi
│   ├── src/
│   │   ├── config/env.ts       # zod ile env doğrulama (fail-fast)
│   │   ├── db/                 # pg Pool adaptörü, migrate runner
│   │   ├── lib/                # errors (RFC 9457), logger (pino), crypto, cursor
│   │   ├── middleware/         # request-context, authenticate, authorize, csrf, rate-limit, error-handler
│   │   ├── modules/<feature>/  # routes → controller → service → repository (+ schemas)
│   │   ├── openapi.ts          # zod şemalarından OpenAPI 3.1 üretimi
│   │   ├── app.ts / server.ts
│   └── test/                   # vitest + supertest, PGlite (WASM Postgres) üzerinde integration
└── web/                        # Next.js 16 App Router (RSC korumalı sayfalar)
    └── src/app/(auth)/login, (portal)/dashboard|audit-logs|users|api-keys|roles|settings
```

---

## ADR-001 — Audit log listesi için keyset (cursor) pagination

**Karar:** `/api/v1/audit-logs`, `(created_at DESC, id DESC)` sıralı keyset pagination kullanır.
Sorgu: `WHERE tenant_id = $1 AND (created_at, id) < ($ts, $id) ORDER BY created_at DESC, id DESC LIMIT n+1`.
İndeks: `(tenant_id, created_at DESC, id DESC)`.

**Gerekçe:**
- `OFFSET` derin sayfalarda O(offset) satır tarar; append-only, sürekli büyüyen bir tabloda sayfa
  maliyeti sabit kalmalı. Keyset, indeks üzerinde doğrudan konumlanır.
- Yeni kayıtlar eklenirken offset sayfaları kayar (duplicate/skip); keyset kararlıdır.
- `id` tie-breaker'dır: aynı mikro-saniyede oluşan kayıtlarda toplam sıralama garanti edilir.
- `LIMIT n+1` ile `hasMore` ekstra `COUNT(*)` olmadan bulunur.

**İnce nokta:** Postgres `timestamptz` mikro-saniye, JS `Date` mili-saniye hassasiyetindedir.
Cursor'daki zaman damgası `Date`'ten değil, SQL'de `to_char(... 'US')` ile üretilen metinden alınır;
aksi halde sayfa sınırında kayıt atlanır. Cursor, `base64url(JSON)` olarak opak tutulur ve zod ile doğrulanır;
geçersizse `400`. Cursor manipülasyonu tenant sınırını aşamaz çünkü `tenant_id` filtresi her zaman sunucudan gelir.

**Export:** `/api/v1/audit-logs/export` aynı keyset mantığını artan sırada 1000'lik batch'lerle çalıştırır ve
her satırı NDJSON olarak stream eder. Uzun süre açık kalan server-side cursor/bağlantı tutulmaz, backpressure
(`drain`) ve istemci kopması (`close`) ele alınır. Üst sınır export başında sabitlenir (snapshot benzeri sınır).

## ADR-002 — Kimlik doğrulama: cookie session (panel) + access/refresh token (API istemcileri)

**Karar:** Üç kimlik doğrulama yolu, tek bir `req.auth` bağlamına normalize edilir:

| Kanal | Mekanizma | Saklama |
|---|---|---|
| Next.js paneli | Opak session token, `HttpOnly; Secure; SameSite=Lax` cookie | DB'de SHA-256 hash (`sessions`) |
| API istemcileri | 10 dk JWT access token (HS256, `jose`) + opak refresh token | Refresh: DB'de SHA-256 hash |
| Makine-makine | API key `gv_<prefix>_<secret>` | `prefix` (lookup) + SHA-256 hash |

- **Refresh rotation + reuse detection:** Her refresh, eski token'ı `SELECT ... FOR UPDATE` ile kilitler,
  tüketilmiş olarak işaretler ve aynı `family_id` içinde yeni token üretir. Daha önce tüketilmiş bir token
  tekrar gelirse bu çalınma sinyalidir: tüm aile iptal edilir, `auth.refresh_token.reuse_detected` audit kaydı düşülür, `401`.
- **CSRF:** Cookie ile gelen state-changing isteklerde (1) `Origin` allowlist kontrolü ve
  (2) session'a bağlı double-submit token: `X-CSRF-Token == HMAC(CSRF_SECRET, sessionId)`.
  Bearer/API-key istekleri cookie taşımadığı için CSRF'e açık değildir; kontrol atlanır.
- **Hash seçimi:** Parolalar düşük entropili → `argon2id`. Token/API key'ler 256-bit rastgele → SHA-256 yeterli
  ve O(1) lookup sağlar (argon2 her istekte pahalı olurdu).
- **Trade-off:** JWT stateless olduğu için kullanıcı devre dışı bırakılsa bile access token ≤10 dk geçerlidir;
  refresh ve session anında iptal edilir.

## ADR-003 — RBAC ve tenant izolasyonu

- Roller sabit ve global: `owner > admin > auditor > viewer` (rank). İzinler `permissions` + `role_permissions`
  (M:N, 3NF) tablolarında; uygulama başlangıçta bir kez cache'ler.
- Her repository fonksiyonu `tenantId` parametresi alır ve her sorguda `tenant_id = $1` uygular.
  Başka tenant'ın kaynağına erişim `404` döner (varlık sızdırmamak için `403` değil).
- Kullanıcı kendi rank'ından yüksek rol atayamaz; son `owner` düşürülemez (`FOR UPDATE` ile kilitlenerek kontrol edilir → `409`).
- Yetkisiz erişimler `authz.denied` olarak audit'e yazılır (anomali özetinin girdisi).
- Gelecek adım (defense-in-depth): Postgres Row-Level Security + `SET LOCAL app.tenant_id`.

## ADR-004 — Değiştirilemez (append-only) audit log

- `BEFORE UPDATE OR DELETE` (row) ve `BEFORE TRUNCATE` (statement) trigger'ları exception fırlatır.
- **Tamper-evidence:** Her tenant için hash zinciri: `hash = sha256(prev_hash | alanlar)`, `chain_seq` tenant başına
  artan. Trigger, `pg_advisory_xact_lock(tenant)` ile eşzamanlı insert'leri serileştirir.
  `/api/v1/audit-logs/verify` zinciri `LAG()` window function ile doğrular.
- `created_at` trigger'da `clock_timestamp()` ile zorlanır (istemci geçmiş tarih yazamaz); yalnızca seed
  oturumu `guardvault.allow_backdate` ayarıyla demo verisi üretebilir.
- Kritik değişiklik ve audit kaydı **aynı transaction'da** yazılır: değişiklik commit olduysa kaydı da vardır.
- Production sertleştirmesi: uygulama DB rolüne `audit_logs` üzerinde yalnızca `INSERT, SELECT` grant'i.

## ADR-005 — Hata modeli, gözlemlenebilirlik ve rate limiting

- Tüm hatalar `application/problem+json` (RFC 9457): `type, title, status, detail, instance, requestId`.
  Doğrulama hataları `422` + `errors[]`; bozuk JSON/cursor `400`. Stack trace yalnızca loglarda.
- `pino` JSON log: `timestamp, level, requestId, traceId (W3C traceparent), tenantId, userId, durationMs`;
  `authorization`, `cookie`, `x-api-key` redakte edilir.
- Rate limit: auth uçlarında `IP + tenantSlug`, write uçlarında `tenantId` (anonimse IP) anahtarlı; `429` + `Retry-After`.
  Bellek içi store tek instance içindir; yatay ölçekte Redis store'a geçilir (aynı arayüz).
