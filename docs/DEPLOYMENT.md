# Rasana — Setup, Development & Deployment

## Prerequisites

* Node.js ≥ 20.9 (developed on Node 26) and pnpm 12 (`corepack enable`)
* PostgreSQL 16 and Redis 7 (Docker Compose provides both; for a machine without Docker see "Local run without Docker")
* Docker + Docker Compose v2 for the containerised stack
* Optional: Playwright Chromium for browser E2E (`pnpm --filter @rasana/web exec playwright install chromium`)

## 1. Quick start with Docker Compose

```bash
cp .env.example .env
# edit .env: POSTGRES_PASSWORD, JWT_ACCESS_SECRET (openssl rand -hex 48), CREDENTIAL_ENCRYPTION_KEY (openssl rand -hex 32)
docker compose up -d --build
docker compose run --rm migrate        # prisma migrate deploy
docker compose run --rm seed           # roles + permissions (SEED_DEMO=true adds demo data)
```

| URL | Service |
| --- | --- |
| http://localhost:8080 | Web dashboard (via Nginx) |
| http://localhost:8080/api/v1/health | API health |
| http://localhost:8080/api/docs | Swagger UI (when `SWAGGER_ENABLED=true`) |
| http://localhost:8080/api/v1/openapi.json | OpenAPI document |

Demo login (only with `SEED_DEMO=true`): `demo@rasana.app` / `Demo@12345`.

Services: `postgres`, `redis`, `api` (NestJS), `worker` (BullMQ), `web` (Next.js), `nginx`.
The API healthcheck uses `/api/v1/health/ready`; Nginx proxies `/api/*` → `api:4000` and `/` → `web:3000`.

### Production notes for Compose
* Terminate TLS in front of Nginx (or add a TLS server block) and set `COOKIE_SECURE=true`, `APP_URL`, `API_PUBLIC_URL`,
  `CORS_ORIGINS` to the HTTPS origin. Enable the HSTS line in `nginx/security-headers.conf`.
* Register `https://<domain>/api/v1/integrations/basalam/callback` as the redirect URI in the Basalam developer panel and set `BASALAM_REDIRECT_URI` to the same value.
* The API and worker run as non-root users, handle `SIGTERM` gracefully (HTTP drain, Prisma/Redis/queue close).
* Uploaded images live in the `uploads` volume; back up `pgdata` and `uploads`.
* Scale `worker` replicas freely (BullMQ distributes jobs). For multiple `api` replicas, move throttler storage to Redis.

## 2. Local run without Docker (Windows / any OS)

The repository was developed and tested on Windows 11 without Docker, using portable PostgreSQL 16 and Redis binaries
(`.local-infra/`). The same steps apply with system packages:

```bash
# 1) Start PostgreSQL (db: rasana, user postgres) and Redis (127.0.0.1:6379)
# 2) Install dependencies
pnpm install
# 3) Configure environment
cp .env.example apps/api/.env        # set DATABASE_URL, REDIS_URL, JWT_ACCESS_SECRET, CREDENTIAL_ENCRYPTION_KEY (COOKIE_SECURE=false)
cp apps/api/.env apps/worker/.env    # worker ignores API-only vars
# 4) Database
pnpm db:deploy                       # prisma migrate deploy (or pnpm db:migrate in development)
pnpm db:seed                         # roles + permissions; SEED_DEMO=true for demo data
# 5) Build shared package, then run
pnpm build:shared
pnpm dev                             # api (:4000), web (:3000), worker — in parallel
# or production-style:
pnpm build && pnpm --filter @rasana/api start & pnpm --filter @rasana/worker start & pnpm --filter @rasana/web start
```

The web app proxies `/api/v1/*` to `API_INTERNAL_URL` (default `http://localhost:4000`) via a Next.js rewrite, so
cookies are first-party on `http://localhost:3000`.

Environment variables: see `.env.example` (root, for Compose) and the same keys for `apps/api/.env` / `apps/worker/.env`.
Notable ones:

| Variable | Meaning |
| --- | --- |
| `DATABASE_URL`, `REDIS_URL` | PostgreSQL / Redis connection strings. |
| `JWT_ACCESS_SECRET` | ≥ 32 chars; placeholder values are rejected in production. |
| `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_DAYS` | Access token lifetime (default 900) and refresh rotation lifetime (30). |
| `CREDENTIAL_ENCRYPTION_KEY` | 32-byte key (64 hex chars or base64) for AES-256-GCM integration credentials. |
| `APP_URL`, `API_PUBLIC_URL`, `CORS_ORIGINS` | Public URLs; CORS allowlist (comma separated). |
| `COOKIE_SECURE`, `COOKIE_DOMAIN`, `TRUST_PROXY` | Cookie flags and proxy trust. |
| `UPLOAD_DIR`, `MAIL_OUTBOX_DIR`, `SMTP_URL`, `MAIL_FROM` | File storage and mail delivery (no SMTP → local JSON outbox). |
| `MAIL_DEV_EXPOSE_TOKENS` | Development/test only: returns verification/invitation tokens in responses. Never enable in production. |
| `THROTTLE_LIMIT`, `THROTTLE_TTL_SECONDS`, `AUTH_THROTTLE_LIMIT` | Rate limiting. |
| `BASALAM_CLIENT_ID`, `BASALAM_CLIENT_SECRET`, `BASALAM_REDIRECT_URI` | OAuth2 app credentials (optional; PAT mode works without them). |
| `BASALAM_API_BASE_URL`, `BASALAM_AUTH_BASE_URL`, `BASALAM_SSO_BASE_URL` | Basalam endpoints (override only for testing/proxies). |
| `SCHEDULED_SYNC_ENABLED`, `SCHEDULED_SYNC_CRON`, `WORKER_CONCURRENCY` | Worker scheduling and concurrency. |
| `SWAGGER_ENABLED`, `LOG_LEVEL` | API docs toggle and log level. |

## 3. Database commands

```bash
pnpm db:generate   # prisma generate
pnpm db:migrate    # prisma migrate dev
pnpm db:deploy     # prisma migrate deploy
pnpm db:seed       # idempotent: roles/permissions; SEED_DEMO=true → demo org
pnpm db:reset      # prisma migrate reset --force (dev only)
```

## 4. Health checks & observability

* `GET /api/v1/health` — liveness with `{ database, redis }` checks.
* `GET /api/v1/health/ready` — readiness (DB + Redis ping).
* `GET /api/v1/health/queues` — BullMQ counters.
* Every response carries `X-Request-Id`; error bodies include the same `requestId` for correlation.
* Worker logs structured JSON (pino) including `syncJobId`, `organizationId`, queue name, attempts.
* Failed BullMQ jobs are retained (`removeOnFail: false`) and listed in `GET /api/v1/jobs/overview` (`deadLetter`).

## 5. Graceful shutdown

* API: `SIGTERM`/`SIGINT` → `app.close()` → HTTP server stops accepting, Prisma `$disconnect`, Redis `quit`, BullMQ queues closed.
* Worker: closes BullMQ workers (waits for in-flight jobs), queues, Redis connections, Prisma.
* Compose/Docker use `STOPSIGNAL SIGTERM`.

## 6. Nginx

`nginx/nginx.conf` defines upstreams `api:4000` and `web:3000`, security headers (`nginx/security-headers.conf`),
proxy settings (`nginx/proxy_params_rasana.conf`), per-IP rate limits and connection limits. TLS is expected to
terminate at this layer or in front of it.

## 7. Building images manually

```bash
docker build -f apps/api/Dockerfile -t rasana-api .
docker build -f apps/worker/Dockerfile -t rasana-worker .
docker build -f apps/web/Dockerfile --build-arg API_INTERNAL_URL=http://api:4000 -t rasana-web .
```

Multi-stage builds: workspace-aware `pnpm install --frozen-lockfile`, Prisma client generation, compiled `dist/`,
`pnpm deploy --prod` runtime trees, non-root `rasana` user.

## 8. Testing commands

See [TESTING.md](TESTING.md).
