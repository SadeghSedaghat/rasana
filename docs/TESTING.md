# Rasana — Testing

All suites below were executed on the development machine (Windows 11, Node 26, local PostgreSQL 16 on `:5433`,
Redis on `:6379`). Results are reported in the final summary of the task; do not assume a suite passed without running it.

## Suites

| Suite | Command | What it covers |
| --- | --- | --- |
| API unit tests (Jest) | `pnpm --filter @rasana/api test` | Basalam adapter (21 tests: OAuth URL/token exchange/refresh, error mapping, product/order payloads against the documented schemas, shipping-method codes, unsupported capabilities); order state machine; RBAC matrix; AES-256-GCM crypto; sanitisers; date ranges; audit scrubbing; image magic-byte detection. |
| Worker unit tests (Jest) | `pnpm --filter @rasana/worker test` | Scheduled-sync tick (due/disabled/not-due, idempotency collision, interval clamp); notification delivery processor. |
| API integration/e2e tests (Jest + Supertest, real Postgres + Redis) | `pnpm --filter @rasana/api test:e2e` | Full HTTP pipeline against `rasana_test`: auth & security (15), tenant isolation & RBAC (12), products/inventory/orders/customers/analytics/audit/settings (14), Basalam integration over real HTTP against a local spec-compliant server (11). |
| Browser E2E (Playwright, Chromium) | see below | Registration → login → org creation → dashboard; product create + inventory adjust + image upload; customer + manual order lifecycle + payment; dashboard/analytics with real data; Basalam OAuth connection via fake SSO + manual sync processed by the real worker + order push; team invite, audit logs, notifications, settings; auth redirects/logout. |

### Test database

Integration tests use a dedicated database (`rasana_test`, override with `TEST_DATABASE_URL`) and Redis DB 1
(`TEST_REDIS_URL`). `apps/api/test/setup-e2e.ts` runs `prisma migrate deploy` and seeds roles/permissions before the
suite; each test truncates all business tables. The test environment disables throttling (`THROTTLE_DISABLED=true`)
except in the dedicated rate-limit test, which boots a second app instance with throttling enabled.

```bash
# one-time: create the test database
createdb -h 127.0.0.1 -p 5433 -U postgres rasana_test
pnpm --filter @rasana/api test          # unit
pnpm --filter @rasana/api test:e2e      # integration (--runInBand)
pnpm --filter @rasana/worker test       # worker unit
```

## Running the Playwright suite

The browser tests need the full stack running and the API/worker pointed at the bundled fake Basalam server
(`tests/e2e/fake-basalam.mjs`), because the integration-flow test performs a real OAuth redirect and sync.

```bash
# 1) fake Basalam (SSO consent redirect + documented endpoints)
node tests/e2e/fake-basalam.mjs 4999 &

# 2) API with OAuth client credentials and higher auth throttle (the suite performs many logins from one IP)
cd apps/api
AUTH_THROTTLE_LIMIT=1000 THROTTLE_LIMIT=5000 \
BASALAM_API_BASE_URL=http://127.0.0.1:4999 BASALAM_AUTH_BASE_URL=http://127.0.0.1:4999 BASALAM_SSO_BASE_URL=http://127.0.0.1:4999 \
BASALAM_CLIENT_ID=e2e-client BASALAM_CLIENT_SECRET=e2e-secret \
node dist/main.js &

# 3) worker pointed at the fake Basalam
cd ../worker
BASALAM_API_BASE_URL=http://127.0.0.1:4999 BASALAM_AUTH_BASE_URL=http://127.0.0.1:4999 BASALAM_SSO_BASE_URL=http://127.0.0.1:4999 \
BASALAM_CLIENT_ID=e2e-client BASALAM_CLIENT_SECRET=e2e-secret \
node dist/main.js &

# 4) web (production build)
cd ../web && pnpm build && pnpm start &

# 5) run
pnpm --filter @rasana/web exec playwright install chromium   # once
pnpm --filter @rasana/web test:e2e
```

The suite uses fresh email addresses per run, so it can be repeated against the same database. Screenshots/traces
of failures are written to `test-results/`, the HTML report to `tests/e2e/playwright-report/`.

## Security tests (locations)

* Unauthorized access, tampered/expired tokens, cookie CSRF, origin rejection, rate limiting — `apps/api/test/auth.e2e-spec.ts`.
* Cross-tenant access (BOLA/IDOR, foreign IDs in filters/payloads/bulk ops, analytics/audit isolation) — `apps/api/test/tenant-isolation.e2e-spec.ts`.
* Privilege escalation (invite/update higher roles, owner protection, self-suspension, invitation email binding) — `tenant-isolation.e2e-spec.ts`.
* Invalid / expired / reused refresh tokens — `auth.e2e-spec.ts`.
* Input manipulation (mass assignment on register/product/order, float/negative prices, SQL-injection-like search, SVG/spoofed image upload, path traversal) — `auth.e2e-spec.ts`, `products-orders.e2e-spec.ts`.
* Credential protection (encrypted at rest, never returned, state hashed, no PKCE params, single-use state) — `integrations.e2e-spec.ts`, `domain.spec.ts`.

## Manual verification performed

* Real API → BullMQ (Redis) → worker round trip: a `FULL` sync enqueued through `POST /api/v1/integrations/:id/sync`
  was consumed by the worker and the job row reached `COMPLETED` with `SyncLog` entries and a notification.
* Production Next.js build (`next build`), API `nest build`, worker `tsc`, and TypeScript type-checks for all packages.
* Docker Compose files were authored but **not executed on the development machine** (Docker is not installed there);
  the application was run directly with local PostgreSQL and Redis instead.
