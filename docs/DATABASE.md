# Rasana — Database Design

PostgreSQL 16 via Prisma ORM (`packages/shared/prisma/schema.prisma`). Migrations live in
`packages/shared/prisma/migrations`; the idempotent seed is `packages/shared/prisma/seed.ts`.

## Entity overview

```
User ─┬─< OrganizationMember >─ Organization ─┬─< Category (self-referencing tree)
      │        │                               ├─< Product ─┬─< ProductImage
      │        └─ Role ─< RolePermission >─ Permission     ├─< ProductVariant
      │                                                    ├─< InventoryTransaction
      ├─< RefreshToken (familyId = session)                └─< OrderItem
      ├─< EmailVerificationToken / PasswordResetToken
      ├─< OrganizationInvitation (invitedBy)        Organization ─< Customer ─< Order ─< Payment
      ├─< Notification                              Order ─< OrderStatusHistory
      ├─< AuditLog                                  Order >── OrderItem
      └─< OAuthState                                Organization ─< Integration ─┬─ IntegrationCredential (1:1)
                                                                                 ├─< SyncJob ─< SyncLog
                                                                                 └─< OAuthState
```

## Tables (all UUID primary keys, `createdAt`/`updatedAt` where mutable)

### Identity & access

| Model | Key columns | Constraints / indexes | Notes |
| --- | --- | --- | --- |
| `User` | `email` (unique), `passwordHash` (Argon2id PHC string), `failedLoginCount`, `lockedUntil`, `passwordChangedAt`, `emailVerifiedAt`, `isActive` | `@@index([email])` | `passwordChangedAt` invalidates access tokens issued earlier (logout-all / password change). |
| `Organization` | `name`, `slug` (unique), `currency`, `timezone`, `locale`, `settings` (JSON), `deletedAt` | `@@index([deletedAt])` | Soft delete. `settings` holds typed operational settings. |
| `Role` | `name` (enum `RoleName`, unique), `isSystem` | — | 5 system roles seeded. |
| `Permission` | `key` (unique), `group`, `description` | — | 34 permissions seeded from `PERMISSIONS`. |
| `RolePermission` | `(roleId, permissionId)` PK | `@@index([permissionId])` | Matrix snapshot. |
| `OrganizationMember` | `organizationId`, `userId`, `roleId`, `status` (ACTIVE/SUSPENDED), `deletedAt` | `@@unique([organizationId, userId])`, `@@index([userId, deletedAt])`, `@@index([organizationId, deletedAt])` | Suspension/removal is enforced on every request by `OrgAccessGuard`. |
| `OrganizationInvitation` | `email`, `roleId`, `tokenHash` (unique), `status`, `expiresAt`, `acceptedAt`, `invitedById` | `@@index([organizationId, status])`, `@@index([email, status])` | Raw token is never stored. |
| `RefreshToken` | `userId`, `familyId`, `tokenHash` (unique), `expiresAt`, `revokedAt`, `revokedReason`, `replacedById`, `lastUsedAt`, `userAgent`, `ipHash` | `@@index([userId, revokedAt])`, `@@index([familyId])`, `@@index([expiresAt])` | One row per rotation; `familyId` = session. Reuse of a rotated token revokes the family. |
| `EmailVerificationToken` / `PasswordResetToken` | `userId`, `tokenHash` (unique), `expiresAt`, `usedAt` | `@@index([userId])` | SHA-256 hashes only; single use. |

### Catalog & inventory

| Model | Key columns | Constraints / indexes | Notes |
| --- | --- | --- | --- |
| `Category` | `organizationId`, `name`, `slug`, `parentId` (self FK, SET NULL), `externalId`, `externalProvider` | `@@unique([organizationId, slug])`, `@@unique([organizationId, externalProvider, externalId])`, `@@index([organizationId, deletedAt])`, `@@index([parentId])` | Categories imported from a marketplace are linked via `externalId`; product push requires such a category. |
| `Product` | `organizationId`, `categoryId` (SET NULL), `name`, `sku`, `price`/`compareAtPrice`/`costPrice` (`BigInt`), `stock`, `lowStockThreshold`, `status` (DRAFT/ACTIVE/ARCHIVED), `weight`, `metadata`, `externalId`, `externalVendorId`, `externalStatus`, `lastSyncedAt`, `deletedAt` | `@@unique([organizationId, sku])`, `@@unique([organizationId, externalId])`, `@@index([organizationId, deletedAt])`, `@@index([organizationId, status])`, `@@index([organizationId, categoryId])`, `@@index([organizationId, name])`, `@@index([organizationId, createdAt])` | Soft delete. `externalId` is the marketplace product id (provider-agnostic). Stock is the sum of active variants when variants exist. |
| `ProductImage` | `organizationId`, `productId` (CASCADE), `url`, `alt`, `sortOrder`, `isPrimary` | `@@index([productId, sortOrder])`, `@@index([organizationId])` | |
| `ProductVariant` | `organizationId`, `productId` (CASCADE), `name`, `sku`, `price`, `stock`, `attributes` (JSON `[{property,value}]`), `externalId`, `isActive`, `deletedAt` | `@@unique([organizationId, sku])`, `@@index([productId, deletedAt])` | Mirrors marketplace variations. |
| `InventoryTransaction` | `organizationId`, `productId`, `variantId` (SET NULL), `type` (INITIAL/ADJUSTMENT/SALE/RETURN/RESTOCK/ORDER_CANCELLED/SYNC), `quantity` (signed), `balanceAfter`, `reason`, `referenceType`, `referenceId`, `createdById` | `@@index([organizationId, productId, createdAt])`, `@@index([organizationId, createdAt])`, `@@index([variantId])` | Append-only ledger written in the same transaction as the stock change. |

### Sales

| Model | Key columns | Constraints / indexes | Notes |
| --- | --- | --- | --- |
| `Customer` | `organizationId`, `name`, `phone`, `email`, `address`, `city`, `province`, `postalCode`, `externalId`, `externalSource`, `totalSpent`, `orderCount`, `lastOrderAt`, `deletedAt` | `@@unique([organizationId, externalId])`, `@@unique([organizationId, phone])`, `@@index([organizationId, deletedAt])`, `@@index([organizationId, name])` | Marketplace customers get `externalId` (e.g. Basalam user id); stats are recomputed with aggregates after every order change. |
| `Order` | `organizationId`, `orderNumber`, `customerId` (SET NULL), `status`, `paymentStatus`, `source` (MANUAL/BASALAM/…), `externalId`, `externalStatus`, `subtotal`, `discountTotal`, `shippingTotal`, `taxTotal`, `total`, `amountPaid`, `currency`, shipping fields, `trackingCode`, `notes`, lifecycle timestamps, `metadata` | `@@unique([organizationId, orderNumber])`, `@@unique([organizationId, source, externalId])`, `@@index([organizationId, status])`, `@@index([organizationId, paymentStatus])`, `@@index([organizationId, placedAt])`, `@@index([organizationId, createdAt])`, `@@index([organizationId, customerId])` | The composite unique on `(organizationId, source, externalId)` is the idempotency guard for marketplace imports (`externalId` is NULL for manual orders, which Postgres treats as distinct). |
| `OrderItem` | `organizationId`, `orderId` (CASCADE), `productId` (SET NULL), `variantId` (SET NULL), `name`, `sku`, `unitPrice`, `quantity`, `total`, `externalId`, `metadata` | `@@index([orderId])`, `@@index([organizationId, productId])` | `name`/`sku`/`unitPrice` are snapshots so history survives product edits/deletes. |
| `OrderStatusHistory` | `organizationId`, `orderId` (CASCADE), `fromStatus`, `toStatus`, `note`, `changedById` | `@@index([orderId, createdAt])` | |
| `Payment` | `organizationId`, `orderId` (CASCADE), `amount`, `method`, `status`, `reference`, `paidAt`, `createdById` | `@@index([organizationId, orderId])`, `@@index([organizationId, status])`, `@@index([organizationId, createdAt])` | Supports partial payments; API rejects overpayment. |

### Integrations & synchronization

| Model | Key columns | Constraints / indexes | Notes |
| --- | --- | --- | --- |
| `Integration` | `organizationId`, `provider` (BASALAM), `name`, `authMode` (OAUTH/PERSONAL_TOKEN), `status` (PENDING_AUTH/CONNECTED/ERROR/DISCONNECTED), `externalAccountId`, `externalShopId`, `externalShopName`, `scopes`, `settings`, last-sync timestamps, `lastError`, `deletedAt` | `@@unique([organizationId, provider])`, `@@index([organizationId, deletedAt])`, `@@index([status])` | One integration per provider per organization. |
| `IntegrationCredential` | `integrationId` (unique, CASCADE), `organizationId`, `ciphertext`, `iv`, `authTag`, `keyVersion`, `expiresAt`, `lastRefreshedAt` | `@@index([organizationId])` | AES-256-GCM encrypted JSON `{accessToken, refreshToken?, tokenType, scopes}`; never returned by any API. |
| `OAuthState` | `organizationId`, `userId`, `integrationId`, `provider`, `stateHash` (unique), `redirectUri`, `codeVerifierEncrypted` (reserved, unused for Basalam), `expiresAt`, `consumedAt` | `@@index([integrationId])`, `@@index([expiresAt])` | Single-use, 10-minute TTL, bound to the initiating user. |
| `SyncJob` | `organizationId`, `integrationId`, `type` (PRODUCTS/ORDERS/FULL), `status`, `trigger`, `progress`, `total`, `processed`, counters (`createdCount`, `updatedCount`, `skippedCount`, `failedCount`), `cursor`, `errorMessage`, `attempts`, `bullJobId`, `idempotencyKey`, timestamps | `@@unique([organizationId, idempotencyKey])`, `@@index([organizationId, createdAt])`, `@@index([integrationId, createdAt])`, `@@index([organizationId, status])`, **partial unique** `SyncJob_one_active_per_type ON ("integrationId","type") WHERE status IN ('QUEUED','RUNNING')` | The partial unique index is the DB-level idempotency guard for concurrent sync triggers (migration `20261222000000_category_external_and_sync_guard`). |
| `SyncLog` | `organizationId`, `syncJobId` (CASCADE), `integrationId` (SET NULL), `level`, `message`, `context` (JSON), `entityType`, `entityId` | `@@index([organizationId, createdAt])`, `@@index([syncJobId, createdAt])` | Structured per-job logs. |

### Observability

| Model | Key columns | Constraints / indexes | Notes |
| --- | --- | --- | --- |
| `AuditLog` | `organizationId` (SET NULL on org delete → CASCADE), `actorUserId` (SET NULL), `actorEmail`, `action`, `entityType`, `entityId`, `ip`, `userAgent`, `metadata` | `@@index([organizationId, createdAt])`, `@@index([actorUserId, createdAt])`, `@@index([action])` | Metadata is scrubbed of secret-like keys before insert. |
| `Notification` | `organizationId`, `userId` (NULL = org-wide), `type`, `title`, `body`, `link`, `metadata`, `readAt` | `@@index([organizationId, userId, readAt])`, `@@index([organizationId, createdAt])` | |

## Design decisions

1. **UUID v4 primary keys everywhere** — safe to expose, no cross-tenant enumeration via sequential ids.
2. **Money as `BigInt`** (integer Rial/Toman, no floats) — serialized as decimal strings by `ResponseInterceptor`
   to avoid precision loss. All arithmetic happens in services/transactions.
3. **Tenant key on every row** (`organizationId`) even where reachable through a parent — makes every query
   tenant-scoped by construction and enables composite unique constraints per organization.
4. **Soft deletion** on `Organization`, `OrganizationMember`, `Category`, `Product`, `ProductVariant`, `Customer`
   (`deletedAt`) to preserve order/payment history; hard delete only through explicit cascade rules.
5. **Snapshot columns on `OrderItem`** — product name/SKU/price are copied at order time.
6. **Denormalised customer stats** (`totalSpent`, `orderCount`, `lastOrderAt`) recomputed with `aggregate()` in
   the same flow as order mutations (and by sync) to keep list queries index-friendly.
7. **Append-only ledgers** — `InventoryTransaction`, `OrderStatusHistory`, `Payment`, `AuditLog`, `SyncLog`.
8. **Credential material isolated** in `IntegrationCredential` with ciphertext/iv/authTag split columns and
   `keyVersion` for future key rotation.
9. **Idempotency at the database** — unique `(organizationId, source, externalId)` for marketplace orders,
   unique `(organizationId, externalId)` for products, and the partial unique index on active `SyncJob`s.
10. **Partial indexes** where Prisma cannot express them (low-stock filter, active sync jobs) are written as raw
    SQL in the migration and used through parameterised `$queryRaw` / `$executeRaw` — never string interpolation.
11. **Refresh-token rotation** rows are kept after revocation (`revokedAt`, `replacedById`) so reuse can be detected
    and the whole `familyId` revoked.

## Migrations

```bash
pnpm db:migrate      # prisma migrate dev (development, creates migration)
pnpm db:deploy       # prisma migrate deploy (production)
pnpm db:generate     # prisma generate
pnpm db:seed         # roles + permissions (SEED_DEMO=true adds demo org/user/products/orders)
pnpm db:reset        # prisma migrate reset --force (development only)
```

`packages/shared/prisma/migrations/20261221143811_init` creates the schema; `20261222000000_category_external_and_sync_guard`
adds marketplace category linkage and the active-sync-job guard.
