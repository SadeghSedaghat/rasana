# Basalam Integration

Source of truth: <https://developers.basalam.com/> — Quick Start, Scopes, SDK docs and the API Gateway OpenAPI 3.1
specification (`openapi.basalam.com`). Every endpoint, parameter, payload field and status code used by the adapter
is taken from those documents. Nothing below is guessed.

Adapter: `packages/shared/src/basalam/basalam.adapter.ts` (`BasalamAdapter implements IntegrationProviderAdapter`).
Status mapping: `mapBasalamParcelStatus` in `packages/shared/src/order-state.ts`.

## Base URLs

| Purpose | URL |
| --- | --- |
| API gateway | `https://openapi.basalam.com` (`BASALAM_API_BASE_URL`) |
| Token exchange / whoami | `https://auth.basalam.com` (`BASALAM_AUTH_BASE_URL`) |
| User consent (SSO) | `https://basalam.com/accounts/sso` (`BASALAM_SSO_BASE_URL`) |

## Authentication methods (both documented)

### 1. Personal Access Token (PAT) — recommended for a single store

1. The operator creates a token in the Basalam developer panel ("توکن‌های دسترسی شخصی") with scopes
   `vendor.product.read`, `vendor.product.write`, `vendor.parcel.read`, `vendor.parcel.write`, `vendor.profile.read`.
2. In Rasana: **Integrations → Basalam → Personal Access Token**, paste the token.
3. The API calls `GET /v1/users/me` with `Authorization: Bearer <token>`, reads `vendor.id` (required for all
   vendor-scoped endpoints) and stores the token **AES-256-GCM encrypted** in `IntegrationCredential`.
4. The token is never returned by any API and never logged.

### 2. OAuth2 Authorization Code flow — for public apps

Requires `BASALAM_CLIENT_ID`, `BASALAM_CLIENT_SECRET` and a redirect URI registered with Basalam
(`BASALAM_REDIRECT_URI`, default `http://<api>/api/v1/integrations/basalam/callback`).

```
Browser ──► GET https://basalam.com/accounts/sso?client_id&scope&redirect_uri&state
        ──► user approves ──► redirect_uri?code=…&state=…
        ──► API callback forwards code+state to /integrations/basalam/callback (web)
        ──► web POSTs /api/v1/integrations/basalam/oauth/complete (authenticated, same-origin)
API     ──► validates state (single-use, 10 min, SHA-256 hashed at rest, bound to user + organization)
        ──► POST https://auth.basalam.com/oauth/token  (JSON)
            { grant_type: "authorization_code", client_id, client_secret, redirect_uri, code }
        ──► GET /v1/users/me  (authenticate + read vendor)
        ──► stores access_token + refresh_token encrypted, expiresAt = now + expires_in
```

* **PKCE is not documented by Basalam** and is therefore **not sent** (`code_challenge` / `code_verifier` absent).
* `state` is generated with 256 bits of randomness, stored only as a hash, consumed atomically, and rejected if
  it belongs to a different user or organization.
* The code exchange happens only on the server. `client_secret` never reaches the browser.
* Access tokens are sent as `Authorization: Bearer <access_token>`.

### Token refresh and revocation

* The token response includes `refresh_token` and `expires_in` (~366 days). The Quick Start does **not** document a
  refresh grant. Rasana attempts `POST /oauth/token` with `grant_type=refresh_token` when a token is expired or a
  request returns 401. If Basalam rejects the grant, the credential is marked expired and the integration status
  becomes `ERROR`; the operator must reconnect. **This behaviour is unverified against the production service.**
* **No revocation endpoint is documented.** `BasalamAdapter.revokeCredentials()` throws `UNSUPPORTED`.
  Disconnecting in Rasana deletes the stored credential locally; the UI states this explicitly.

## Endpoints used by the adapter

| Capability | Method & path | Notes |
| --- | --- | --- |
| Current user / vendor | `GET /v1/users/me` | `vendor.id` → `externalShopId`; required for vendor-scoped calls. |
| Categories | `GET /v1/categories` | Tree (`children`), flattened and imported as `Category` rows with `externalProvider = BASALAM`. |
| List vendor products | `GET /v1/vendors/{vendor_id}/products` | `page`, `per_page`, `sort=id:desc`. Response `{ data, total_count, result_count, total_page, page, per_page }`. |
| Create product | `POST /v1/vendors/{vendor_id}/products` | Body follows `CreateProductSchema`: `name`, `category_id`, `status` (2976 published / 3790 unpublished), `preparation_days`, `package_weight`, `is_wholesale`, plus `primary_price`, `stock`, `sku`, `brief`, `description`, `weight`, `photo`/`photos`. |
| Update product | `PATCH /v1/products/{product_id}` | `PatchUpdateProductSchema` — only changed fields. Unpublish = `status: 3790`. |
| Upload image | `POST /v1/files` | multipart `file` + `file_type=product.photo` → `{ id }`. Implemented in the adapter (`uploadProductImage`); the current UI push flow does not upload local images. |
| List vendor orders | `GET /v1/vendor-parcels` | `items.vendor_ids=<vendor_id>` (required), `per_page` ≤ 30, `cursor` (cursor pagination), optional `created_at[gte]`. |
| Order detail | `GET /v1/vendor-parcels/{parcel_id}` | |
| Confirm order | `POST /v1/vendor-parcels/{parcel_id}/set-preparation` | Pushed when a marketplace order is moved to `CONFIRMED`. |
| Register shipment | `POST /v1/vendor-parcels/{parcel_id}/set-posted` | Body `{ shipping_method: <int code>, tracking_code? }`. Pushed on `SHIPPED`. Codes: SPECIAL 3197, EXPRESS 3198, COURIER 3259, TRANSIT 5137, TIPAX 4040, MAHEX 6102, CHAPAR 6101, AMADAST 6110, DECA 6111, CHEETA 6112, BOXIT 6113, SALAM_RESAN 6114, DIGIEXPRESS 7058, TOPIN 7059, PARSI 7060, PINEX 7061, SALAM_GATE 7062, IREX 7075, POSTEX 7076. |

## Parcel status mapping

| Basalam status id | Name | Rasana status |
| --- | --- | --- |
| 3739 | NEW_ORDER | `PENDING` |
| 3237 | PREPARATION_IN_PROGRESS | `CONFIRMED` |
| 3238 | POSTED | `SHIPPED` |
| 5017 | WRONG_TRACKING_CODE | `SHIPPED` (external label kept in `externalStatus`) |
| 3195 | SATISFIED | `DELIVERED` |
| 3233 | DEFINITIVE_DISSATISFACTION | `REFUNDED` |
| 3067 | CANCEL | `CANCELLED` |
| 3572, 3740, 4633, 5075, 6440 | not delivered / problem reported / cancel requests / delay agreement | no direct equivalent — local status is kept, the Basalam title is stored in `externalStatus` |

Conflict resolution (`resolveSyncedOrderStatus`): local terminal states (`CANCELLED`, `REFUNDED`) are never overwritten
by non-terminal remote states; remote terminal states always win; otherwise the further-along status wins.

## Unsupported capabilities (surfaced in the UI)

| Feature | Status | What Rasana does instead |
| --- | --- | --- |
| Token revocation | Not documented | Local credential deletion on disconnect; user is told to revoke from their Basalam account. |
| PKCE | Not documented | Not sent. |
| Order creation / cancellation / arbitrary status change by vendor | No endpoint | Only `CONFIRMED` and `SHIPPED` are pushed; local cancel/refund stays local and is noted as not pushed. |
| Vendor product deletion | No endpoint | `deleteProduct()` throws `UNSUPPORTED`; unpublish via `PATCH status=3790` is available through `updateProduct`. |
| Refresh token grant | Not documented | Attempted; on rejection the integration is marked `ERROR` and must be reconnected. |
| Webhooks | Documented (`/v1/webhooks*`) | Not implemented; synchronization is polling-based. |
| Rate limits | No numeric limit published | Adapter handles HTTP 429 with `Retry-After` / `X-RateLimit-Reset` and backs off (exponential + jitter). |

These are exposed by `GET /api/v1/integrations/providers` (`capabilities.notes[]`) and rendered on the Basalam setup page.

## Synchronization behaviour

* Triggered manually (`POST /integrations/:id/sync` with `PRODUCTS | ORDERS | FULL`) or by the worker's scheduled tick
  (`SCHEDULED_SYNC_CRON`, default every 15 minutes; per-integration `autoSync` + `syncIntervalMinutes`).
* The API creates a `SyncJob` (DB-level unique guard: one QUEUED/RUNNING job per integration+type) and enqueues a
  BullMQ job. The worker calls `SyncEngine.runSyncJob(syncJobId)`.
* **Products**: page through `GET /v1/vendors/{id}/products` (50/page). Upsert by `(organizationId, externalId)`.
  Unchanged rows are skipped; changes update price/stock/status/category/description and write an `InventoryTransaction`
  (`type = SYNC`) when stock changes. Variants are synced as `ProductVariant`. Categories are imported on demand.
  Unpublished products are stored as `DRAFT`. SKU conflicts fall back to `BSL-{externalId}`.
* **Orders**: cursor pagination (30/page, the documented maximum). Incremental by default (`created_at[gte]` =
  last successful orders sync − 1h overlap); `settings.fullOrderSync = true` disables the filter. Orders are upserted
  by `(organizationId, source=BASALAM, externalId)` — duplicates are impossible. Customers are matched by Basalam
  user id. Payments are recorded for paid orders (`paid_at` present). Status changes append `OrderStatusHistory`
  and create notifications. Items whose product is not yet synced are linked once the product exists.
* **Retries**: engine retries `RATE_LIMITED`, `SERVER_ERROR`, `NETWORK` with exponential backoff + jitter
  (`1s, 2s, 4s…` capped at 30 s, honouring `Retry-After`), 4 attempts. BullMQ additionally retries the job 5×
  with exponential backoff. Auth failures (`401/403`, rejected refresh) are not retried and set the integration to `ERROR`.
* **Observability**: `SyncJob` counters (`createdCount`, `updatedCount`, `skippedCount`, `failedCount`, `cursor`,
  `attempts`), `SyncLog` entries per page/retry/error, notifications `SYNC_COMPLETED` / `SYNC_FAILED`.
* **Outbound**: `POST /products/:id/push-to-basalam` creates (requires a Basalam-linked category) or updates the
  product; order transitions `CONFIRMED` → `set-preparation` and `SHIPPED` → `set-posted` (requires `shippingMethod`).

## What requires real credentials

* Any live call to Basalam (PAT or OAuth) — the test suites use a local spec-compliant HTTP server instead
  (`apps/api/test/integrations.e2e-spec.ts`, `tests/e2e/fake-basalam.mjs`); no test claims a real Basalam call succeeded.
* Token refresh acceptance and real rate-limit headers (undocumented).
* `vendor.id` presence (accounts without a store cannot use vendor APIs — the API returns `NO_VENDOR`).
