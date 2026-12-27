# Rasana — Security

Reference model: OWASP ASVS (authentication, session management, access control, input validation, crypto,
logging, communications). This document maps each control to its implementation and the test that covers it.

## Authentication & sessions

| Control | Implementation | Verified by |
| --- | --- | --- |
| Password hashing | Argon2id (`m=19456 KiB, t=2, p=1`) via `argon2` — `AuthService.hashPassword` | `auth.e2e-spec.ts` (PHC string starts with `$argon2id$`, plaintext never stored/returned) |
| Password policy | 10–128 chars, upper + lower + digit (`PASSWORD_REGEX`) enforced by DTO + Zod on the client | `auth.e2e-spec.ts` |
| Short-lived access tokens | HS256 JWT, default 900 s (`ACCESS_TOKEN_TTL_SECONDS`), payload `{sub, sid, typ:'access', iat, exp}` | `auth.e2e-spec.ts` |
| Refresh token storage | 256-bit random, only SHA-256 hash stored, delivered in HttpOnly `SameSite=Strict` cookie scoped to `/api/v1/auth` | `auth.e2e-spec.ts` (cookie flags) |
| Refresh rotation + reuse detection | Every refresh revokes the old token and issues a new one in the same `familyId`; presenting a revoked token revokes the whole family | `auth.e2e-spec.ts` |
| Revocation | Logout (family), logout-all (all tokens + `passwordChangedAt`), password reset/change (all sessions + token invalidation), member suspension/removal (tenant access) | `auth.e2e-spec.ts`, `tenant-isolation.e2e-spec.ts` |
| Brute force / credential stuffing | Per-IP throttling on auth routes, per-account lockout after 5 failures for 15 min, constant-time dummy verify for unknown emails, uniform `INVALID_CREDENTIALS` | `auth.e2e-spec.ts` |
| Account enumeration | Register returns a generic conflict; login, forgot-password, resend-verification behave identically for unknown accounts | `auth.e2e-spec.ts` |
| Email verification & reset tokens | 256-bit random, SHA-256 at rest, single-use, 30-minute TTL; invitation tokens 7 days bound to email | `auth.e2e-spec.ts`, `tenant-isolation.e2e-spec.ts` |
| Session management | `GET /auth/sessions`, revoke one, logout-all; sessions listed with UA and timestamps (IP is stored hashed) | `auth.e2e-spec.ts` |
| JWT secret hygiene | `JWT_ACCESS_SECRET` ≥ 32 chars; placeholder values rejected in production (`loadEnv`) | `loadEnv` unit path |

## Authorization (RBAC + tenant isolation)

* **Backend enforcement only.** `OrgAccessGuard` loads the caller's ACTIVE membership for `X-Organization-Id` and checks
  `@RequirePermissions(...)` / `@RequireOrgRoles(...)` on every tenant route. The frontend hides nothing as a security control.
* **Never trust client IDs.** `organizationId` always comes from `req.membership`. User IDs come from the verified JWT.
  Prices, totals, discounts, payment amounts, stock effects are computed server-side (`orders.service.ts`).
* **BOLA / IDOR.** Every query is filtered by `organizationId`; foreign IDs return 404. Foreign IDs in filters or
  payloads (categoryId, customerId, productId, bulk ids) are validated against the tenant.
* **Privilege escalation.** Invitations and role updates reject roles above the actor's rank (`PRIVILEGE_ESCALATION`);
  OWNER is immutable (`OWNER_PROTECTED`); only OWNER deletes the org; a user cannot suspend themselves.
* **Invitation binding.** Acceptance requires the signed-in user's email to match the invitation email.
* Covered by `apps/api/test/tenant-isolation.e2e-spec.ts` (12 tests) and the RBAC unit tests in `domain.spec.ts`.

## Input validation & injection

* Global `ValidationPipe`: `whitelist: true`, `forbidNonWhitelisted: true`, `transform` — unknown fields (mass assignment) are rejected with 422.
* DTOs use `class-validator` types (`@IsUUID`, `@IsInt`, `@Min/@Max`, `@Matches`, `@MaxLength`, `@IsIn`) — no free-form objects except bounded `shippingAddress`.
* Prisma parameterises all queries; raw SQL (`$queryRaw`) is only used with tagged templates and bound parameters (`analytics.service.ts`, `products.service.ts`). No string-concatenated SQL anywhere.
* SQL-injection style search input is treated literally (`products-orders.e2e-spec.ts`).
* Free text is sanitised (`sanitizePlainText`: control characters stripped, whitespace collapsed, length capped).
  Product descriptions are stored and rendered as **plain text** (React escapes), never `dangerouslySetInnerHTML`.
* JSON body limit 256 KB, urlencoded 64 KB; non-object bodies rejected (`INVALID_BODY`); Nginx caps request bodies at 5 MB.

## XSS

* React renders all user data as text; no `dangerouslySetInnerHTML` in the codebase.
* Strict CSP: the web app sends `default-src 'self'; script-src 'self' 'unsafe-inline'; …; frame-ancestors 'none'; form-action 'self'`.
  The API sends `default-src 'none'; frame-ancestors 'none'` (JSON only).
* `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` (API) / `strict-origin-when-cross-origin` (web).
* Uploaded images: only JPEG/PNG/WebP/GIF detected by magic bytes (SVG/HTML rejected), stored under random UUID names,
  served with `nosniff` and a fixed `Content-Type` from the server-side detection. Stored XSS via filenames is impossible.

## CSRF

* Access/refresh cookies are `SameSite=Strict` and `HttpOnly`.
* `CsrfGuard`: rejects any unsafe request whose `Origin` is not in the allowlist; cookie-authenticated unsafe requests
  without a Bearer token must send `X-Requested-With: rasana-web` (not settable cross-origin without a CORS preflight).
* CORS: explicit allowlist (`CORS_ORIGINS`), `credentials: true`, no wildcard, unknown origins are not reflected.
* API clients using `Authorization: Bearer` are not vulnerable to CSRF and are not required to send the header.

## SSRF

* The only outbound requests are to the configured Basalam base URLs (`BASALAM_API_BASE_URL`, `BASALAM_AUTH_BASE_URL`,
  `BASALAM_SSO_BASE_URL`). No user-supplied URL is ever fetched by the server.
* Image URLs stored from the marketplace are only rendered as `<img src>` in the browser (and are not fetched server-side).
* Basalam path parameters are `encodeURIComponent`-escaped and validated (numeric ids).

## Secrets & credentials

* Integration tokens: AES-256-GCM with a random 96-bit IV per write, key from `CREDENTIAL_ENCRYPTION_KEY` (32 bytes, validated at boot).
  Ciphertext, IV and auth tag are stored separately; the plaintext is never returned by any endpoint or written to logs.
* `client_secret`, SMTP URL, JWT secret and encryption key live only in environment variables; nothing secret is exposed to the Next.js bundle (`NEXT_PUBLIC_*` contains only the API base path).
* Logs: `AllExceptionsFilter` logs message + short stack for 5xx only; request bodies, tokens, cookies are never logged. Mail bodies (which contain tokens) are written to a local outbox or sent over SMTP, never logged.
* Audit metadata is scrubbed of keys matching `password|token|secret|authorization|cookie|ciphertext|apiKey` (`scrubMetadata`).
* `.env` files are git-ignored; `.env.example` contains placeholders only.

## Transport & headers

* `helmet` in the API, security headers in `next.config.ts`, duplicated and extended in Nginx (`nginx/security-headers.conf`).
* HSTS enabled in production (`COOKIE_SECURE=true`, `helmet.hsts`); enable the HSTS header in Nginx when TLS terminates there.
* `trust proxy` is opt-in (`TRUST_PROXY=true` in Compose) so `req.ip` reflects `X-Forwarded-For` only behind Nginx.

## Rate limiting & abuse

* `@nestjs/throttler` global bucket (300/min/IP default) + stricter `auth` bucket (5–10/min).
* Nginx `limit_req` (30 r/s API, 10 r/min auth) and `limit_conn` per IP.
* Upload size limits (3 MB images, 2 MB avatar), 100-ID cap on bulk operations, 50-item cap on manual orders, 366-day analytics range cap.
* Sync jobs: one active job per integration+type (DB partial unique index); failed jobs kept for inspection.

## Audit logging

Sensitive actions recorded with actor, IP, user agent, entity and scrubbed metadata:
`auth.register/login/login_failed/login_blocked/logout/logout_all/refresh_reuse_detected/password_reset_requested/password_reset/password_changed/email_verified`,
`organization.created/updated/deleted`, `settings.updated`, `member.invited/invitation_revoked/invitation_accepted/updated/removed`,
`product.created/updated/deleted/bulk_*/image_added/image_removed/pushed_to_basalam`, `inventory.adjusted`,
`order.created/status_changed/shipping_updated`, `payment.recorded`, `customer.created/updated/deleted`,
`integration.oauth_started/connected/disconnected/settings_updated/sync_triggered/sync_retried/sync_cancelled`, `profile.updated/avatar_updated`.

## Known limitations / operational notes

* Access tokens are stateless JWTs: a revoked session's access token remains valid until expiry (≤ 15 min), except after
  logout-all / password change where `passwordChangedAt` invalidates tokens issued in earlier seconds.
* The local mail outbox (`var/mail-outbox`) stores verification/reset tokens on disk when SMTP is not configured — development only.
* `MAIL_DEV_EXPOSE_TOKENS=true` returns verification/invitation tokens in API responses for automated tests; it is off by default and must never be enabled in production.
* Webhooks from Basalam are not implemented (polling sync only).
* Rate-limit state is in-memory per API instance; with multiple API replicas use a shared throttler storage (Redis).
