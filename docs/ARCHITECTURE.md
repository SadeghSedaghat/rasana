# Rasana — Architecture

Rasana is a multi-tenant e-commerce management and marketplace-integration platform built as a
**modular monolith** (NestJS API) plus a separate **background worker** (BullMQ), a **Next.js** web app,
**PostgreSQL** and **Redis**.

```
┌──────────────┐     HTTPS      ┌───────────────┐      ┌──────────────────────────────┐
│   Browser    │ ─────────────► │     Nginx     │ ───► │  web  (Next.js App Router)   │
└──────────────┘                │ reverse proxy │      │  /api/v1/* rewritten to API  │
                                └───────┬───────┘      └──────────────────────────────┘
                                        │ /api/*
                                        ▼
                        ┌───────────────────────────────────────────┐
                        │            api  (NestJS, /api/v1)          │
                        │  guards: Throttler → JWT → CSRF → Org/RBAC │
                        │  modules: auth, organizations, products,   │
                        │  orders, customers, analytics, integrations│
                        └───────┬─────────────────────┬─────────────┘
                                │ Prisma              │ BullMQ (producer)
                                ▼                     ▼
                        ┌──────────────┐      ┌──────────────┐      ┌──────────────────────┐
                        │  PostgreSQL  │      │    Redis     │ ───► │  worker (BullMQ)     │
                        │  (tenant     │      │ queues:      │      │  sync / notifications│
                        │   scoped)    │      │ rasana-sync  │      │  / analytics         │
                        └──────────────┘      │ rasana-notif │      └──────────┬───────────┘
                                              │ rasana-analyt│                 │ HTTPS
                                              └──────────────┘                 ▼
                                                                   ┌──────────────────────┐
                                                                   │ Basalam Open API     │
                                                                   │ openapi.basalam.com  │
                                                                   │ auth.basalam.com     │
                                                                   │ basalam.com/accounts │
                                                                   └──────────────────────┘
```

## Repository layout

| Path | Responsibility |
| --- | --- |
| `packages/shared` | Prisma schema + migrations + seed, RBAC matrix, order state machine, provider-independent integration contracts, **Basalam adapter**, **sync engine**, credential crypto, queue names, shared helpers. Built to `dist/` and consumed by API and worker. |
| `apps/api` | NestJS REST API (`/api/v1`), OpenAPI docs (`/api/docs`), all domain modules, guards, filters. |
| `apps/worker` | BullMQ consumers: sync jobs, notification delivery, analytics roll-up, scheduled-sync tick. |
| `apps/web` | Next.js App Router dashboard (fa/en, RTL/LTR), shadcn/ui components, TanStack Query, React Hook Form + Zod, Recharts. |
| `nginx/` | Reverse proxy config with security headers and per-IP rate limits. |
| `docs/` | Architecture, database design, API reference, security, Basalam integration notes, deployment, testing. |
| `tests/e2e` | Playwright end-to-end browser tests. |

## Backend modules (`apps/api/src/modules`)

| Module | Responsibilities | Key routes |
| --- | --- | --- |
| `auth` | Register, login, refresh rotation + reuse detection, logout / logout-all, sessions, email verification, password reset/change. Argon2id. | `/auth/*` |
| `users` | Profile, avatar, locale. | `/profile` |
| `organizations` | Organizations CRUD, settings, members, invitations (accept/revoke). | `/organizations/*`, `/settings`, `/members/*`, `/invitations/accept` |
| `members` | Alias module documenting where membership endpoints live (OrganizationsService). | — |
| `roles` | Read-only catalogue of roles + permission matrix. | `/roles` |
| `products` | Product CRUD, variants, images (magic-byte validated), bulk actions, inventory history, stock adjustments. | `/products/*` |
| `categories` | Category tree CRUD, marketplace-imported categories. | `/categories/*` |
| `inventory` | Alias module; inventory ledger written transactionally by products/orders/sync. | `/products/:id/inventory*` |
| `orders` | Manual order creation (server-side pricing), order state machine, shipping, payments, history. | `/orders/*` |
| `customers` | Customer CRUD, purchase history, aggregates. | `/customers/*` |
| `payments` | Payment ledger listing with totals. | `/payments` |
| `analytics` | Dashboard KPIs, revenue series, top products, customer stats, inventory insights, channel sales. All SQL aggregation. | `/dashboard`, `/analytics/*` |
| `notifications` | In-app notifications, unread counts, read state. | `/notifications/*` |
| `integrations` | Provider registry, OAuth2 start/complete, PAT connect, test, sync trigger, jobs/logs, retry/cancel, disconnect, push product, push order status. | `/integrations/*`, `/products/:id/push-to-basalam` |
| `basalam` | Alias module re-exporting IntegrationsModule (adapter lives in `packages/shared/src/basalam`). | — |
| `jobs` | Queue health, sync statistics, analytics refresh trigger. | `/jobs/*` |
| `settings` | Organization settings + audit-log listing. | `/settings`, `/audit-logs` |
| `health` | Liveness/readiness + queue check. | `/health`, `/health/ready`, `/health/queues` |
| `uploads` | Serves stored product images with `nosniff` + immutable cache headers. | `/uploads/products/:filename` |

Cross-cutting (`apps/api/src/common`): `config/env.ts` (fail-fast env validation), `prisma`, `redis`, `queue`
(BullMQ producers), `audit` (secret-scrubbing audit writer), `mail` (SMTP or file outbox), `guards`
(`JwtAuthGuard`, `CsrfGuard`, `OrgAccessGuard`), `filters/AllExceptionsFilter`, `interceptors/ResponseInterceptor`
(envelope + BigInt serialization), `dto/common.dto.ts` (pagination).

## Request pipeline

1. **helmet** security headers, request-id middleware, 256 KB JSON / 64 KB form limits, cookie parser, CORS allowlist.
2. **ThrottlerGuard** — global limit (default 300/min/IP) and stricter `auth` bucket on auth endpoints (5–10/min).
3. **JwtAuthGuard** — verifies short-lived HS256 access token (Bearer header or `rasana_access` HttpOnly cookie),
   rejects disabled users and tokens older than `passwordChangedAt`.
4. **CsrfGuard** — rejects disallowed `Origin`; for cookie-authenticated unsafe requests requires `X-Requested-With: rasana-web`.
5. **OrgAccessGuard** — resolves the organization from `X-Organization-Id`, loads the caller's ACTIVE membership
   (never trusting client IDs), enforces `@RequirePermissions(...)` / `@RequireOrgRoles(...)`.
6. **ValidationPipe** — `whitelist` + `forbidNonWhitelisted` + `transform`; unknown fields are rejected (mass-assignment protection).
7. Controller → Service → Prisma. Every service method receives `organizationId` from `req.membership`, never from input.
8. **ResponseInterceptor** — `{ success: true, data, meta? }`; paginated results become `data: [...]` + `meta`.
9. **AllExceptionsFilter** — `{ success: false, error: { code, message, details?, requestId } }`; 5xx details are logged, never returned.

## Multi-tenancy

* Every tenant-owned table has `organizationId` (UUID FK, `ON DELETE CASCADE`).
* The tenant context comes **only** from the membership lookup in `OrgAccessGuard`.
* Reads/updates/deletes use `findFirst({ where: { id, organizationId } })` (or `updateMany`/`deleteMany` scoped by
  `organizationId`) — cross-tenant IDs yield `404`.
* Unique constraints are composite with `organizationId` (e.g. `@@unique([organizationId, sku])`).
* Cross-tenant behaviour is covered by `apps/api/test/tenant-isolation.e2e-spec.ts` (BOLA/IDOR, foreign IDs in
  filters/payloads, bulk ops, analytics/audit isolation, invitation binding).

## RBAC

Roles (hierarchy OWNER > ADMIN > MANAGER > OPERATOR > VIEWER) and permissions are defined once in
`packages/shared/src/permissions.ts`. The seed script mirrors the matrix into `Role`/`Permission`/`RolePermission`;
the API evaluates the same matrix in `OrgAccessGuard`. Privilege-escalation rules are enforced in
`OrganizationsService` (cannot invite/assign a role above your own rank; owner is protected; only OWNER deletes the org).

## Order state machine

`packages/shared/src/order-state.ts` defines the allowed transitions:

```
PENDING → CONFIRMED → PROCESSING → SHIPPED → DELIVERED → REFUNDED
   │          │            │           │
   └──────────┴────────────┴───────────┴────► CANCELLED
```

* `CONFIRMED` decrements stock; `CANCELLED`/`REFUNDED` before delivery restore it. `DELIVERED → REFUNDED` does not restock.
* `REFUNDED` requires `paymentStatus = PAID`.
* Transitions are applied with an optimistic conditional `updateMany({ where: { id, status: from } })`.
* Every transition writes `OrderStatusHistory` and an `InventoryTransaction` in the same DB transaction.

## Integration architecture

```
IntegrationsService ──► MapAdapterRegistry ──► IntegrationProviderAdapter (interface)
        │                                           ▲
        └──► SyncEngine (provider-independent) ─────┘
                     │
                     └── BasalamAdapter (packages/shared/src/basalam/basalam.adapter.ts)
```

* `IntegrationProviderAdapter` (`packages/shared/src/integrations.ts`) is the only contract the core knows:
  `authenticate`, `getStore`, `getCategories`, `getProducts`, `createProduct`, `updateProduct`, `deleteProduct`,
  `uploadProductImage`, `getOrders`, `getOrder`, `markOrderPreparing`, `markOrderShipped`, OAuth methods.
* Adding a provider = implement the interface + register it in `IntegrationsService` (and add the enum value in Prisma).
* `SyncEngine` (`packages/shared/src/sync/engine.ts`) handles credential encryption, refresh, retries with
  exponential backoff + jitter (honouring `Retry-After`), cursor persistence, idempotent upserts, sync logs and
  notifications. It contains no provider-specific code.
* Basalam-specific mapping (status ids, shipping-method codes, payload shapes) lives only in the adapter and in
  `mapBasalamParcelStatus`.

See [BASALAM.md](BASALAM.md) for the documented API surface and unsupported capabilities.

## Background jobs

| Queue | Jobs | Notes |
| --- | --- | --- |
| `rasana-sync` | `sync-products`, `sync-orders`, `sync-full`, `scheduled-sync-tick` | Retry 5× exponential backoff (5 s base); failed jobs kept for inspection (dead-letter); `SyncJob` row tracks progress/counters/cursor. |
| `rasana-notifications` | `deliver-notification` | Optional SMTP fan-out; idempotent via `emailDeliveredAt`. |
| `rasana-analytics` | `analytics-aggregate` (hourly) | Pre-computes 30-day daily roll-ups into Redis. |

Idempotency: `SyncJob` partial unique index `(integrationId, type) WHERE status IN ('QUEUED','RUNNING')` prevents
duplicate active jobs; external IDs are unique per `(organizationId, source, externalId)`; BullMQ job ids are
derived from the `SyncJob` id.

## Frontend

* App Router with a `(app)` route group wrapped by `AppShell` (sidebar, org switcher, notifications bell, locale toggle, profile menu).
* `src/lib/api.ts` — fetch wrapper: in-memory access token, automatic refresh via HttpOnly cookie, `X-Organization-Id`,
  `X-Requested-With`, typed `ApiError`.
* TanStack Query for server state; React Hook Form + Zod for forms; Recharts for charts; sonner for toasts; Radix-based shadcn/ui primitives.
* Persian (RTL, Vazirmatn) is the default; an English UI toggle exists. Every button performs a real action.
