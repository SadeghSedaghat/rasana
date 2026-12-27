# Rasana API Reference (`/api/v1`)

Interactive OpenAPI documentation: **`GET /api/docs`** (Swagger UI) and **`GET /api/v1/openapi.json`**
(enabled when `SWAGGER_ENABLED=true`, default outside production). The generated document lists every route,
DTO and auth requirement.

## Conventions

### Authentication
* `Authorization: Bearer <accessToken>` (short-lived JWT, default 15 min) — for API clients.
* Browser: HttpOnly `rasana_access` / `rasana_refresh` cookies (SameSite=Strict). `rasana_refresh` is scoped to
  `/api/v1/auth`. Cookie-authenticated unsafe requests must send `X-Requested-With: rasana-web`.

### Tenant context
Every tenant-scoped route requires `X-Organization-Id: <uuid>`. The caller must be an ACTIVE member of that
organization; otherwise `403 ORG_ACCESS_DENIED`. Missing header → `400 ORGANIZATION_REQUIRED`.

### Success envelope
```json
{ "success": true, "data": { … } }
```
Paginated lists return `data` as the array plus `meta`:
```json
{ "success": true, "data": [ … ], "meta": { "page": 1, "perPage": 20, "total": 42, "totalPages": 3 } }
```
Money values are integer strings (BigInt serialized as decimal strings). Timestamps are ISO-8601.

### Error envelope
```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "Validation failed", "details": [ { "field": "email", "messages": ["…"] } ], "requestId": "…" } }
```
`requestId` is also returned in the `X-Request-Id` response header.

| HTTP | Typical codes |
| --- | --- |
| 400 | `BAD_REQUEST`, `INVALID_TRANSITION`, `INSUFFICIENT_STOCK`, `INVALID_TOKEN`, `INTEGRATION_NOT_CONNECTED`, `MARKETPLACE_SYNC_FAILED`, `ORGANIZATION_REQUIRED` |
| 401 | `UNAUTHENTICATED`, `INVALID_TOKEN`, `TOKEN_REVOKED`, `INVALID_CREDENTIALS`, `ACCOUNT_LOCKED`, `ACCOUNT_DISABLED`, `INVALID_REFRESH_TOKEN`, `REFRESH_TOKEN_REUSED`, `REFRESH_TOKEN_EXPIRED` |
| 403 | `ORG_ACCESS_DENIED`, `INSUFFICIENT_PERMISSIONS`, `INSUFFICIENT_ROLE`, `PRIVILEGE_ESCALATION`, `OWNER_PROTECTED`, `CSRF_HEADER_MISSING`, `CSRF_ORIGIN_REJECTED`, `INVITATION_EMAIL_MISMATCH` |
| 404 | `*_NOT_FOUND` |
| 409 | `EMAIL_IN_USE`, `SKU_TAKEN`, `PHONE_TAKEN`, `SLUG_TAKEN`, `ALREADY_MEMBER`, `CATEGORY_IN_USE`, `SYNC_ALREADY_RUNNING`, `CONCURRENT_UPDATE` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 422 | `VALIDATION_ERROR` (unknown fields are rejected) |
| 429 | `TOO_MANY_REQUESTS` |
| 500 / 503 | `INTERNAL_ERROR`, `SYSTEM_NOT_READY` |

### Pagination / filtering
List endpoints accept `page` (≥1, default 1) and `perPage` (1–100, default 20; some endpoints cap lower), plus
endpoint-specific `search`, filters and `sortBy`/`sortOrder`.

## Endpoint summary

### Auth — `/auth`
| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/register` | public, 5/min | `{ email, password, name, organizationName? }` → creates user (Argon2id), sends verification email. |
| POST | `/login` | public, 10/min | `{ email, password }` → `{ user, accessToken, expiresIn }` + HttpOnly cookies. Locks after 5 failures / 15 min. |
| POST | `/refresh` | public, 30/min | Rotates refresh token (cookie or body). Reuse revokes the whole family. |
| POST | `/logout` | public | Revokes current session, clears cookies. |
| POST | `/logout-all` | bearer | Revokes every session and invalidates existing access tokens. |
| POST | `/verify-email` | public | `{ token }` single-use. |
| POST | `/resend-verification` | public, 3/min | `{ email }` always 200. |
| POST | `/forgot-password` | public, 5/min | `{ email }` always 200. |
| POST | `/reset-password` | public, 10/min | `{ token, password }`; revokes all sessions. |
| POST | `/change-password` | bearer | `{ currentPassword, newPassword }`; revokes all sessions. |
| GET | `/me` | bearer | Profile + organization memberships. |
| GET | `/sessions` | bearer | Active sessions (rotation families). |
| DELETE | `/sessions/:id` | bearer | Revoke one session. |

### Profile — `/profile`
| GET | `/` | bearer | Profile with memberships. |
| PATCH | `/` | bearer | `{ name?, locale? }`. |
| POST | `/avatar` | bearer | multipart `file` (JPEG/PNG/WebP/GIF ≤ 2 MB, magic-byte checked). |

### Organizations, members & settings
| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/organizations` | bearer | Organizations the caller belongs to. |
| POST | `/organizations` | bearer | `{ name, description?, slug? }` — caller becomes OWNER. |
| GET | `/organizations/current` | `org:read` | Organization details + counts. |
| PATCH | `/organizations/current` | `org:update` | `{ name?, description?, currency?, timezone?, locale? }`. |
| DELETE | `/organizations/current` | OWNER | `{ confirmName }` must equal the organization name (soft delete). |
| GET / PATCH | `/settings` | `settings:read` / `settings:update` | `{ timezone, locale, currency, lowStockThreshold, orderPrefix, notifyOnNewOrder, notifyOnLowStock, notifyOnSyncFailure }`. |
| GET | `/members` | `members:read` | Members with role/status. |
| GET / POST | `/members/invitations` | `members:read` / `members:invite` | List / `{ email, role }` (role ≤ caller rank; ADMIN/MANAGER/OPERATOR/VIEWER). |
| DELETE | `/members/invitations/:id` | `members:invite` | Revoke pending invitation. |
| POST | `/invitations/accept` | bearer | `{ token }` — email must match the invited address. |
| PATCH | `/members/:id` | `members:update` | `{ role?, status? }`. |
| DELETE | `/members/:id` | `members:remove` | Soft-remove member (owner protected). |
| GET | `/roles` | `roles:read` | Roles, permission matrix, catalogue, caller's role. |

### Catalog — `/products`, `/categories`
| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/products` | `products:read` | `search, status, categoryId, lowStock, sortBy, sortOrder, page, perPage`. |
| POST | `/products` | `products:create` | `{ name, sku, price, stock?, categoryId?, shortDescription?, description?, compareAtPrice?, costPrice?, lowStockThreshold?, status?, weight?, barcode?, variants?[] }`. |
| POST | `/products/bulk` | `products:update` (+`products:delete` / `inventory:adjust`) | `{ ids[≤100], action: activate|deactivate|archive|delete|adjust_stock, quantity? }`. |
| GET | `/products/:id` | `products:read` | Product with variants, images, external linkage. |
| PATCH | `/products/:id` | `products:update` | Partial update; `stock` change writes an inventory transaction. |
| DELETE | `/products/:id` | `products:delete` | Soft delete. |
| GET | `/products/:id/inventory` | `inventory:read` | Paginated inventory ledger. |
| POST | `/products/:id/inventory/adjust` | `inventory:adjust` | `{ quantity (signed, non-zero), reason? }`. |
| POST | `/products/:id/images` | `products:update` | multipart `file` (≤3 MB), `alt?`, `isPrimary?`. |
| DELETE | `/products/:id/images/:imageId` | `products:update` | Remove image. |
| POST | `/products/:id/images/:imageId/primary` | `products:update` | Set primary image. |
| POST | `/products/:id/push-to-basalam` | `products:update` + `integrations:manage` | Create/update on the connected Basalam store. |
| GET / POST | `/categories` | `categories:read` / `categories:manage` | `{ name, slug?, description?, parentId?, sortOrder? }`. |
| PATCH / DELETE | `/categories/:id` | `categories:manage` | Update / delete (only when empty). |
| GET | `/uploads/products/:filename` | public | Serves stored images with `nosniff`, immutable cache. |

### Orders, payments, customers
| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/orders` | `orders:read` | `search, status, paymentStatus, source, customerId, from, to, sortBy, sortOrder, page, perPage`. |
| POST | `/orders` | `orders:create` | `{ customerId?, items:[{productId, variantId?, quantity}], shippingMethod?, shippingTotal?, discountTotal?, notes?, shippingAddress?, confirm? }` — prices/totals computed server-side. |
| GET | `/orders/:id` | `orders:read` | Items, payments, status history, `allowedTransitions`. |
| PATCH | `/orders/:id/status` | `orders:update` (+ `orders:cancel` for CANCELLED/REFUNDED) | `{ status, note?, trackingCode?, shippingMethod? }` — state-machine validated; marketplace orders are pushed to Basalam. |
| PATCH | `/orders/:id/shipping` | `orders:update` | `{ shippingMethod?, trackingCode?, notes?, shippingAddress? }`. |
| POST | `/orders/:id/payments` | `payments:manage` | `{ amount, method, reference? }` — overpayment rejected. |
| GET | `/payments` | `payments:read` | Payment ledger with per-status totals. |
| GET / POST | `/customers` | `customers:read` / `customers:create` | Search, sort, paginate. |
| GET / PATCH / DELETE | `/customers/:id` | `customers:read` / `customers:update` / `customers:delete` | Profile, purchase history, stats. |

### Analytics
| GET | `/dashboard?from&to` | `analytics:read` | KPIs (revenue, orders, AOV, products, low stock, customers, pending, inventory value), revenue series, status/payment distribution, recent orders/activity, integration health. |
| GET | `/analytics/revenue?from&to&granularity=day|week|month` | `analytics:read` | Revenue/order/cancelled buckets. |
| GET | `/analytics/products?from&to&limit` | `analytics:read` | Best sellers by revenue. |
| GET | `/analytics/customers?from&to` | `analytics:read` | New/active/returning/repeat, top customers. |
| GET | `/analytics/inventory` | `analytics:read` | Valuation, low/out-of-stock, slow movers. |
| GET | `/analytics/channels?from&to` | `analytics:read` | Orders/revenue per source. |

### Integrations (Basalam)
| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/integrations` | `integrations:read` | Providers, integrations (no secrets), health, queue state. |
| GET | `/integrations/providers` | `integrations:read` | Adapters + capabilities + unsupported notes. |
| POST | `/integrations/basalam/oauth/start` | `integrations:manage` | Returns `{ authorizationUrl, state, expiresAt }`. |
| POST | `/integrations/basalam/oauth/complete` | `integrations:manage` | `{ code, state }` — validates state, exchanges code server-side. |
| GET | `/integrations/basalam/callback` | public | OAuth redirect URI; forwards `code/state/error` to the web app. |
| POST | `/integrations/basalam/connect-token` | `integrations:manage` | `{ token }` PAT. |
| GET | `/integrations/:id` | `integrations:read` | Integration + capabilities + credential metadata (no token). |
| POST | `/integrations/:id/test` | `integrations:sync` | Verify credentials with `GET /v1/users/me`. |
| POST | `/integrations/:id/sync` | `integrations:sync` | `{ type?: PRODUCTS|ORDERS|FULL }` → 202 `{ …job, queued }`. Idempotent while active. |
| PATCH | `/integrations/:id/settings` | `integrations:manage` | `{ autoSync?, syncIntervalMinutes?, fullOrderSync? }`. |
| DELETE | `/integrations/:id` | `integrations:manage` | Disconnect + delete credentials locally. |
| GET | `/integrations/sync-jobs` | `integrations:read` | `integrationId, status, page, perPage`. |
| GET | `/integrations/sync-logs` | `integrations:read` | `syncJobId, integrationId, level, page, perPage`. |
| POST | `/integrations/sync-jobs/:id/retry` | `integrations:sync` | Re-queue failed/partial/cancelled job. |
| POST | `/integrations/sync-jobs/:id/cancel` | `integrations:sync` | Cancel a QUEUED job. |

### Notifications, audit, jobs, health
| Method | Path | Permission | Description |
| --- | --- | --- | --- |
| GET | `/notifications` | member | `unread, type, page, perPage`; `meta.unreadCount`. |
| POST | `/notifications/:id/read` | member | Mark read. |
| POST | `/notifications/read-all` | member | Mark all read. |
| GET | `/audit-logs` | `audit:read` | `action, entityType, actorUserId, from, to, sortOrder`; `meta.actions` for filters. |
| GET | `/jobs/overview` | `integrations:read` | Queue health, sync job stats, dead-letter list. |
| POST | `/jobs/analytics/refresh` | `analytics:read` | Enqueue analytics roll-up (202). |
| GET | `/health` | public | `{ status, checks: { database, redis } }`. |
| GET | `/health/ready` | public | Readiness probe. |
| GET | `/health/queues` | public | Queue counters. |

## Rate limiting
Global default: 300 requests / 60 s per IP (configurable `THROTTLE_LIMIT`, `THROTTLE_TTL_SECONDS`).
Auth endpoints: 5–10 requests / 60 s per IP (`AUTH_THROTTLE_LIMIT` for the shared bucket). Responses include
`X-RateLimit-*` headers; exceeding returns `429`. Nginx adds a second per-IP layer.
