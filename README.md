# رسانا | Rasana

**Full-stack e-commerce management & marketplace integration platform.** Manage products, inventory, orders,
customers, payments and analytics across sales channels from one dashboard — with Basalam (باسلام) as the first
marketplace integration, built on a provider-independent adapter architecture.

| | |
| --- | --- |
| **Frontend** | Next.js 15 (App Router), TypeScript, Tailwind CSS, shadcn/ui (Radix), TanStack Query, React Hook Form, Zod, Recharts, Lucide — dark-first, Persian RTL (Vazirmatn) + English |
| **Backend** | NestJS 11, TypeScript, REST `/api/v1`, Prisma ORM, OpenAPI/Swagger |
| **Data** | PostgreSQL 16, Redis 7 |
| **Jobs** | BullMQ worker (sync, notifications, analytics, scheduling) |
| **Infra** | Docker, Docker Compose, Nginx |
| **Tests** | Jest, Supertest, Playwright |

## Documentation

* [Architecture](docs/ARCHITECTURE.md) — modules, request pipeline, multi-tenancy, RBAC, state machine, adapter/sync engine, queues.
* [Database design](docs/DATABASE.md) — schema, constraints, indexes, design decisions.
* [API reference](docs/API.md) — endpoints, envelopes, error codes (interactive: `/api/docs`).
* [Basalam integration](docs/BASALAM.md) — documented endpoints used, OAuth2/PAT, status mapping, unsupported features.
* [Security](docs/SECURITY.md) — controls mapped to implementation and tests.
* [Deployment](docs/DEPLOYMENT.md) — Docker Compose, local run, env vars, health checks, graceful shutdown, Nginx.
* [Testing](docs/TESTING.md) — suites, commands, security test locations.

## Features

* **Auth & security** — Argon2id, short-lived JWT access tokens, rotating refresh tokens with reuse detection,
  session management, logout-all, email verification, password reset, account lockout, rate limiting, CSRF guard,
  CORS allowlist, helmet, strict input validation.
* **Multi-tenancy & RBAC** — Owner / Admin / Manager / Operator / Viewer; permissions enforced on the API; strict
  organization-scoped queries with dedicated cross-tenant tests.
* **Dashboard & analytics** — real KPIs with period-over-period deltas, date filters, revenue charts, order status
  distribution, recent orders/activity, integration health; revenue trends, best sellers, customer stats, inventory
  insights and channel sales — all computed with database aggregation.
* **Products & inventory** — CRUD, variants, image uploads (magic-byte validated), categories, SKU management,
  bulk operations, low-stock alerts, append-only inventory ledger.
* **Orders** — manual orders with server-side pricing, controlled state machine, stock effects, shipping details,
  partial payments, full status history; marketplace orders with outbound status push.
* **Customers** — profiles, purchase history, aggregates.
* **Basalam integration** — OAuth2 Authorization Code (state validation, no PKCE since undocumented) and Personal
  Access Token; AES-256-GCM encrypted credentials; manual + scheduled sync via BullMQ with retries, exponential
  backoff, rate-limit handling, cursor pagination, idempotent upserts, job/log history, retry/cancel, capability
  reporting that explicitly lists unsupported features.
* **Team, notifications, audit logs, settings, profile** — invitations, role management, permission matrix,
  in-app notifications, audit trail of sensitive operations, organization settings, active sessions.

## Quick start (Docker Compose)

```bash
cp .env.example .env    # set POSTGRES_PASSWORD, JWT_ACCESS_SECRET, CREDENTIAL_ENCRYPTION_KEY
docker compose up -d --build
docker compose run --rm migrate
docker compose run --rm seed        # SEED_DEMO=true for demo data (demo@rasana.app / Demo@12345)
# open http://localhost:8080
```

Local development without Docker and all commands: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Repository layout

```
apps/api        NestJS REST API
apps/worker     BullMQ worker
apps/web        Next.js dashboard
packages/shared Prisma schema/migrations/seed, RBAC, state machine, adapter contracts, Basalam adapter, sync engine
nginx/          reverse proxy configuration
docs/           architecture, database, API, security, Basalam, deployment, testing
tests/e2e/      Playwright tests + fake Basalam server for the E2E flow
```
