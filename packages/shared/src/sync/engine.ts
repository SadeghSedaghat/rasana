/**
 * Provider-independent synchronization engine.
 *
 * The engine only talks to `IntegrationProviderAdapter` — it has no Basalam-specific
 * code paths. Adding a provider = implementing the adapter + registering it.
 *
 * Responsibilities:
 *  - Run a SyncJob (products / orders / full) with retry + exponential backoff, cursor
 *    persistence between pages, rate-limit handling, idempotent upserts and structured logs.
 *  - Encrypt/decrypt provider credentials at rest (AES-256-GCM).
 *  - Credential refresh on expiry / 401.
 *  - Outbound actions (push product, confirm/ship marketplace orders) used by the API.
 */
import { Prisma, PrismaClient } from '@prisma/client';
import { decryptSecret, encryptSecret } from '../crypto';
import {
  AdapterContext,
  AdapterRegistry,
  ExternalOrder,
  ExternalOrderListResult,
  ExternalProduct,
  IntegrationError,
  IntegrationProviderName,
  OAuthTokens,
} from '../integrations';
import { mapBasalamParcelStatus, resolveSyncedOrderStatus, OrderStatusValue } from '../order-state';
import { sanitizePlainText, slugify } from '../utils';

export interface LoggerLike {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
}

export interface EngineRetryOptions {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export interface SyncEngineDeps {
  prisma: PrismaClient;
  registry: AdapterRegistry;
  encryptionKey: Buffer;
  clientCredentials?: Partial<Record<IntegrationProviderName, { clientId: string; clientSecret: string }>>;
  logger?: LoggerLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  /** Hard cap of pages fetched per part per job run (protects against runaway loops). */
  maxPages?: number;
  retry?: EngineRetryOptions;
}

interface StoredCredential {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  scopes?: string[];
}

export interface SyncRunSummary {
  syncJobId: string;
  status: 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'FAILED' | 'SKIPPED';
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  errorMessage?: string;
}

const DEFAULT_RETRY: EngineRetryOptions = { attempts: 4, baseDelayMs: 1000, maxDelayMs: 30_000 };

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

function errorMessage(err: unknown): string {
  if (err instanceof IntegrationError) return `${err.code}: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}

export class SyncEngine {
  private readonly prisma: PrismaClient;
  private readonly registry: AdapterRegistry;
  private readonly encryptionKey: Buffer;
  private readonly logger: LoggerLike;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => Date;
  private readonly maxPages: number;
  private readonly retry: EngineRetryOptions;

  constructor(private readonly deps: SyncEngineDeps) {
    this.prisma = deps.prisma;
    this.registry = deps.registry;
    this.encryptionKey = deps.encryptionKey;
    this.logger = deps.logger ?? { info: () => undefined, warn: () => undefined, error: () => undefined };
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = deps.now ?? (() => new Date());
    this.maxPages = deps.maxPages ?? 200;
    this.retry = deps.retry ?? DEFAULT_RETRY;
  }

  // -------------------------------------------------------------------------
  // Credential storage (encrypted at rest)
  // -------------------------------------------------------------------------

  async saveCredential(integrationId: string, organizationId: string, tokens: OAuthTokens, extra?: { refreshToken?: string }): Promise<void> {
    const stored: StoredCredential = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken ?? extra?.refreshToken,
      tokenType: tokens.tokenType || 'Bearer',
      scopes: tokens.scopes,
    };
    const payload = encryptSecret(JSON.stringify(stored), this.encryptionKey);
    const data = {
      ciphertext: payload.ciphertext,
      iv: payload.iv,
      authTag: payload.authTag,
      keyVersion: 1,
      expiresAt: tokens.expiresAt,
      lastRefreshedAt: this.now(),
    };
    await this.prisma.integrationCredential.upsert({
      where: { integrationId },
      create: { integrationId, organizationId, ...data },
      update: data,
    });
  }

  private loadCredential(row: { ciphertext: string; iv: string; authTag: string }): StoredCredential {
    const plaintext = decryptSecret({ ciphertext: row.ciphertext, iv: row.iv, authTag: row.authTag }, this.encryptionKey);
    return JSON.parse(plaintext) as StoredCredential;
  }

  private async buildContext(integration: { id: string; organizationId: string; provider: IntegrationProviderName; externalShopId: string | null; authMode: string; credential: { ciphertext: string; iv: string; authTag: string; expiresAt: Date | null } | null }): Promise<AdapterContext> {
    if (!integration.credential) throw new IntegrationError('Integration has no stored credentials', 'UNAUTHORIZED');
    const adapter = this.registry.get(integration.provider);
    const stored = this.loadCredential(integration.credential);
    const ctx: AdapterContext = {
      accessToken: stored.accessToken,
      shopId: integration.externalShopId ?? undefined,
    };

    const canRefresh = integration.authMode === 'OAUTH' && !!stored.refreshToken && !!adapter.refreshCredentials;
    const creds = this.deps.clientCredentials?.[integration.provider];

    const doRefresh = async (): Promise<OAuthTokens> => {
      if (!canRefresh || !creds) throw new IntegrationError('No refresh token or client credentials available', 'INVALID_GRANT');
      try {
        const tokens = await adapter.refreshCredentials!({
          clientId: creds.clientId,
          clientSecret: creds.clientSecret,
          refreshToken: stored.refreshToken!,
        });
        if (!tokens.refreshToken) tokens.refreshToken = stored.refreshToken;
        await this.saveCredential(integration.id, integration.organizationId, tokens, { refreshToken: stored.refreshToken });
        stored.accessToken = tokens.accessToken;
        stored.refreshToken = tokens.refreshToken;
        return tokens;
      } catch (err) {
        // Refresh grant is not documented by Basalam — if rejected, the store must re-authorize.
        await this.prisma.integrationCredential.update({ where: { integrationId: integration.id }, data: { expiresAt: new Date(0) } }).catch(() => undefined);
        throw err;
      }
    };

    if (canRefresh && integration.credential.expiresAt && integration.credential.expiresAt.getTime() <= this.now().getTime() + 60_000) {
      // Expired (or about to expire): refresh before the first call.
      try {
        const tokens = await doRefresh();
        ctx.accessToken = tokens.accessToken;
      } catch (err) {
        this.logger.warn({ integrationId: integration.id, err: errorMessage(err) }, 'Proactive token refresh failed');
      }
    }

    // Only offer a refresh callback when a refresh is actually possible (OAuth + refresh token + client creds).
    // Otherwise the adapter would try to refresh a PAT on 401 and mask the real UNAUTHORIZED error.
    if (canRefresh) ctx.refresh = doRefresh;
    ctx.onTokensRefreshed = async (tokens) => {
      stored.accessToken = tokens.accessToken;
    };
    return ctx;
  }

  // -------------------------------------------------------------------------
  // Retry with exponential backoff (honours Retry-After on 429)
  // -------------------------------------------------------------------------

  async withRetry<T>(fn: () => Promise<T>, onRetry?: (err: IntegrationError, attempt: number, delayMs: number) => Promise<void> | void): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= this.retry.attempts; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        const retryable = err instanceof IntegrationError && err.retryable;
        if (!retryable || attempt === this.retry.attempts) throw err;
        let delay = Math.min(this.retry.maxDelayMs, this.retry.baseDelayMs * 2 ** (attempt - 1));
        // Full jitter keeps retries from thundering-herding a rate-limited API.
        delay = Math.floor(delay * (0.5 + Math.random() * 0.5));
        if (err instanceof IntegrationError && err.retryAfterSeconds !== undefined) {
          delay = Math.min(60_000, Math.max(delay, err.retryAfterSeconds * 1000));
        }
        if (onRetry) await onRetry(err, attempt, delay);
        await this.sleep(delay);
      }
    }
    throw lastErr;
  }

  // -------------------------------------------------------------------------
  // Connection helpers (used by the Integrations API module)
  // -------------------------------------------------------------------------

  async authenticateAndStore(integrationId: string, organizationId: string, tokens: OAuthTokens): Promise<{ externalAccountId: string; displayName: string; externalShopId?: string; shopName?: string }> {
    const integration = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration || integration.organizationId !== organizationId) throw new IntegrationError('Integration not found', 'NOT_FOUND');
    const adapter = this.registry.get(integration.provider);
    const tempCtx: AdapterContext = { accessToken: tokens.accessToken };
    const account = await adapter.authenticate(tempCtx);
    await this.saveCredential(integration.id, integration.organizationId, tokens);
    await this.prisma.integration.update({
      where: { id: integration.id },
      data: {
        status: 'CONNECTED',
        externalAccountId: account.externalAccountId,
        externalShopId: account.externalShopId ?? null,
        externalShopName: account.shopName ?? account.displayName,
        lastError: null,
        lastErrorAt: null,
        connectedAt: this.now(),
        ...(tokens.scopes && tokens.scopes.length ? { scopes: tokens.scopes } : {}),
      },
    });
    return account;
  }

  async testConnection(integrationId: string): Promise<{ ok: boolean; account?: { displayName: string; externalShopId?: string; shopName?: string }; error?: string }> {
    const integration = await this.prisma.integration.findUnique({ where: { id: integrationId }, include: { credential: true } });
    if (!integration) throw new IntegrationError('Integration not found', 'NOT_FOUND');
    try {
      const ctx = await this.buildContext(integration);
      const adapter = this.registry.get(integration.provider);
      const account = await this.withRetry(() => adapter.getStore(ctx));
      if (account.externalShopId && account.externalShopId !== integration.externalShopId) {
        await this.prisma.integration.update({ where: { id: integration.id }, data: { externalShopId: account.externalShopId, externalShopName: account.shopName ?? account.displayName } });
      }
      return { ok: true, account: { displayName: account.displayName, externalShopId: account.externalShopId, shopName: account.shopName } };
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
  }

  // -------------------------------------------------------------------------
  // Sync job runner
  // -------------------------------------------------------------------------

  async runSyncJob(syncJobId: string): Promise<SyncRunSummary> {
    const job = await this.prisma.syncJob.findUnique({
      where: { id: syncJobId },
      include: { integration: { include: { credential: true } } },
    });
    if (!job) {
      return { syncJobId, status: 'SKIPPED', created: 0, updated: 0, skipped: 0, failed: 0, errorMessage: 'Sync job not found' };
    }
    if (job.status === 'COMPLETED' || job.status === 'CANCELLED') {
      // Idempotent: a delivered BullMQ job that was already finalized is a no-op.
      return { syncJobId, status: job.status === 'COMPLETED' ? 'COMPLETED' : 'SKIPPED', created: job.createdCount, updated: job.updatedCount, skipped: job.skippedCount, failed: job.failedCount };
    }

    const integration = job.integration;
    await this.prisma.syncJob.update({
      where: { id: job.id },
      data: { status: 'RUNNING', startedAt: job.startedAt ?? this.now(), finishedAt: null, errorMessage: null, attempts: { increment: 1 } },
    });
    await this.log(job.id, job.organizationId, job.integrationId, 'INFO', `Sync started (${job.type}, trigger=${job.trigger})`);

    const counts = { created: 0, updated: 0, skipped: 0, failed: 0 };
    const errors: string[] = [];
    let authFailure = false;
    let pagesProcessed = 0;

    // ERROR integrations may still be synced (e.g. a retry after a transient outage or a re-enabled token).
    if (!['CONNECTED', 'ERROR'].includes(integration.status) || !integration.credential) {
      const message = 'Integration is not connected or has no credentials';
      await this.finishJob(job.id, 'FAILED', counts, message, job.organizationId, job.integrationId);
      return { syncJobId: job.id, status: 'FAILED', ...counts, errorMessage: message };
    }

    try {
      const ctx = await this.buildContext(integration);
      const adapter = this.registry.get(integration.provider);

      if (job.type === 'PRODUCTS' || job.type === 'FULL') {
        try {
          pagesProcessed += await this.syncProducts(job, ctx, counts);
        } catch (err) {
          errors.push(`products: ${errorMessage(err)}`);
          if (this.isAuthError(err)) authFailure = true;
          await this.log(job.id, job.organizationId, job.integrationId, 'ERROR', `Product sync failed: ${errorMessage(err)}`);
        }
        await this.prisma.integration.update({
          where: { id: integration.id },
          data: errors.some((e) => e.startsWith('products:')) ? {} : { lastProductsSyncAt: this.now() },
        });
      }

      if (job.type === 'ORDERS' || job.type === 'FULL') {
        try {
          pagesProcessed += await this.syncOrders(job, ctx, counts, integration.settings);
        } catch (err) {
          errors.push(`orders: ${errorMessage(err)}`);
          if (this.isAuthError(err)) authFailure = true;
          await this.log(job.id, job.organizationId, job.integrationId, 'ERROR', `Order sync failed: ${errorMessage(err)}`);
        }
        await this.prisma.integration.update({
          where: { id: integration.id },
          data: errors.some((e) => e.startsWith('orders:')) ? {} : { lastOrdersSyncAt: this.now() },
        });
      }

      void adapter;
    } catch (err) {
      errors.push(errorMessage(err));
      if (this.isAuthError(err)) authFailure = true;
    }

    const failedParts = errors.length;
    const totalParts = job.type === 'FULL' ? 2 : 1;
    let status: SyncRunSummary['status'];
    if (failedParts === 0) status = 'COMPLETED';
    else if (failedParts < totalParts || counts.created + counts.updated + counts.skipped > 0) status = 'PARTIALLY_COMPLETED';
    else status = 'FAILED';
    const message = errors.length ? errors.join(' | ').slice(0, 1000) : undefined;

    await this.finishJob(job.id, status, counts, message, job.organizationId, job.integrationId, pagesProcessed);
    await this.prisma.integration.update({
      where: { id: integration.id },
      data: authFailure
        ? { status: 'ERROR', lastError: message?.slice(0, 500) ?? null, lastErrorAt: this.now() }
        : status === 'FAILED'
          ? { lastError: message?.slice(0, 500) ?? null, lastErrorAt: this.now() }
          : { status: 'CONNECTED', lastError: null, lastErrorAt: null, lastSyncAt: this.now() },
    });

    if (status === 'COMPLETED' || status === 'PARTIALLY_COMPLETED') {
      await this.prisma.integration.update({ where: { id: integration.id }, data: { lastSyncAt: this.now() } });
    }

    await this.notify(
      job.organizationId,
      status === 'FAILED' ? 'SYNC_FAILED' : 'SYNC_COMPLETED',
      status === 'FAILED' ? 'همگامسازی ناموفق بود' : 'همگامسازی تکمیل شد',
      status === 'FAILED'
        ? `همگامسازی با خطا مواجه شد: ${message ?? 'خطای نامشخص'}`
        : `${counts.created} مورد جدید، ${counts.updated} بهروزرسانی، ${counts.skipped} بدون تغییر${counts.failed ? `، ${counts.failed} خطا` : ''}.`,
      `/integrations`,
      { syncJobId: job.id, status, ...counts },
    );

    this.logger.info({ syncJobId: job.id, organizationId: job.organizationId, status, ...counts }, 'Sync job finished');
    return { syncJobId: job.id, status, ...counts, errorMessage: message };
  }

  private isAuthError(err: unknown): boolean {
    return err instanceof IntegrationError && (err.code === 'UNAUTHORIZED' || err.code === 'FORBIDDEN' || err.code === 'INVALID_GRANT' || err.code === 'INVALID_CREDENTIALS');
  }

  private async finishJob(
    jobId: string,
    status: 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'FAILED',
    counts: { created: number; updated: number; skipped: number; failed: number },
    message: string | undefined,
    organizationId: string,
    integrationId: string,
    pagesProcessed = 0,
  ): Promise<void> {
    const processed = counts.created + counts.updated + counts.skipped;
    await this.prisma.syncJob.update({
      where: { id: jobId },
      data: {
        status,
        createdCount: counts.created,
        updatedCount: counts.updated,
        skippedCount: counts.skipped,
        failedCount: counts.failed,
        processed,
        progress: 100,
        errorMessage: message ?? null,
        finishedAt: this.now(),
      },
    });
    await this.log(jobId, organizationId, integrationId, status === 'COMPLETED' ? 'INFO' : status === 'PARTIALLY_COMPLETED' ? 'WARN' : 'ERROR', `Sync finished: ${status}`, {
      ...counts,
      pagesProcessed,
      ...(message ? { error: message } : {}),
    });
  }

  private async log(syncJobId: string | null, organizationId: string, integrationId: string | null, level: 'INFO' | 'WARN' | 'ERROR', message: string, context: Record<string, unknown> = {}, entity?: { type: string; id: string }): Promise<void> {
    try {
      await this.prisma.syncLog.create({
        data: {
          organizationId,
          syncJobId,
          integrationId,
          level,
          message: message.slice(0, 1000),
          context: context as Prisma.InputJsonValue,
          entityType: entity?.type,
          entityId: entity?.id,
        },
      });
    } catch (err) {
      this.logger.error({ err: errorMessage(err) }, 'Failed to persist sync log');
    }
  }

  private async notify(organizationId: string, type: 'SYNC_COMPLETED' | 'SYNC_FAILED' | 'INTEGRATION_ERROR' | 'LOW_STOCK', title: string, body: string, link: string | null, metadata: Record<string, unknown>): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: { organizationId, type, title, body, link, metadata: metadata as Prisma.InputJsonValue },
      });
    } catch (err) {
      this.logger.warn({ err: errorMessage(err) }, 'Failed to create notification');
    }
  }

  // -------------------------------------------------------------------------
  // Product synchronization
  // -------------------------------------------------------------------------

  private async syncProducts(
    job: { id: string; organizationId: string; integrationId: string },
    ctx: AdapterContext,
    counts: { created: number; updated: number; skipped: number; failed: number },
  ): Promise<number> {
    const adapter = this.registry.get((await this.getProvider(job.integrationId)));
    const categoryMap = await this.loadCategoryMap(job.organizationId, job.integrationId, ctx, job.id);
    let page = 1;
    let pages = 0;
    let totalPages: number | null = null;

    while (pages < this.maxPages) {
      const result = await this.withRetry(
        () => adapter.getProducts(ctx, { page, perPage: 50 }),
        async (err, attempt, delay) => {
          await this.log(job.id, job.organizationId, job.integrationId, 'WARN', `Rate limit / transient error on products page ${page}; retrying (attempt ${attempt}, delay ${delay}ms): ${err.message}`);
        },
      );
      totalPages = result.totalPages ?? totalPages;
      for (const ext of result.items) {
        try {
          const outcome = await this.upsertExternalProduct(job, ext, categoryMap);
          counts[outcome] += 1;
        } catch (err) {
          counts.failed += 1;
          await this.log(job.id, job.organizationId, job.integrationId, 'ERROR', `Failed to persist product ${ext.externalId}: ${errorMessage(err)}`, {}, { type: 'product', id: ext.externalId });
        }
      }
      pages += 1;
      await this.prisma.syncJob.update({
        where: { id: job.id },
        data: { processed: counts.created + counts.updated + counts.skipped + counts.failed, createdCount: counts.created, updatedCount: counts.updated, skippedCount: counts.skipped, failedCount: counts.failed },
      });
      if (result.items.length === 0) break;
      if (totalPages !== null ? page >= totalPages : result.items.length < result.perPage) break;
      page += 1;
    }
    return pages;
  }

  private async getProvider(integrationId: string): Promise<IntegrationProviderName> {
    const row = await this.prisma.integration.findUniqueOrThrow({ where: { id: integrationId }, select: { provider: true } });
    return row.provider as IntegrationProviderName;
  }

  /**
   * Pulls the provider's category tree and upserts matching local Category rows so that synced
   * products can be filed under real categories. Returns externalId → local category id.
   */
  private async loadCategoryMap(organizationId: string, integrationId: string, ctx: AdapterContext, jobId: string): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const existing = await this.prisma.category.findMany({
      where: { organizationId, externalProvider: 'BASALAM', externalId: { not: null }, deletedAt: null },
      select: { id: true, externalId: true },
    });
    for (const c of existing) if (c.externalId) map.set(c.externalId, c.id);

    try {
      const adapter = this.registry.get(await this.getProvider(integrationId));
      const remote = await this.withRetry(() => adapter.getCategories(ctx));
      for (const cat of remote) {
        if (map.has(cat.externalId)) continue;
        const slug = `basalam-${cat.externalId}`;
        const row = await this.prisma.category.upsert({
          where: { organizationId_slug: { organizationId, slug } },
          create: {
            organizationId,
            name: sanitizePlainText(cat.title, { maxLength: 120 }) || `Basalam ${cat.externalId}`,
            slug: slugify(slug),
            externalId: cat.externalId,
            externalProvider: 'BASALAM',
          },
          update: { externalId: cat.externalId, externalProvider: 'BASALAM' },
          select: { id: true },
        });
        map.set(cat.externalId, row.id);
      }
    } catch (err) {
      await this.log(jobId, organizationId, integrationId, 'WARN', `Could not load marketplace categories: ${errorMessage(err)}`);
    }
    return map;
  }

  private async upsertExternalProduct(
    job: { id: string; organizationId: string; integrationId: string },
    ext: ExternalProduct,
    categoryMap: Map<string, string>,
  ): Promise<'created' | 'updated' | 'skipped'> {
    const organizationId = job.organizationId;
    const now = this.now();
    const name = sanitizePlainText(ext.title, { maxLength: 200 }) || `Product ${ext.externalId}`;
    const price = BigInt(Math.max(0, Math.round(ext.price)));
    const stock = Math.max(0, Math.round(ext.stock));
    const status = ext.published === false ? 'DRAFT' : 'ACTIVE';
    const categoryId = ext.categoryExternalId ? (categoryMap.get(ext.categoryExternalId) ?? null) : null;
    const metadata = {
      basalam: {
        externalId: ext.externalId,
        statusName: ext.statusName ?? null,
        statusValue: ext.statusValue ?? null,
        preparationDays: ext.preparationDays ?? null,
        packageWeight: ext.packageWeight ?? null,
        photoUrl: ext.photoUrl ?? null,
      },
    };

    const existing = await this.prisma.product.findFirst({ where: { organizationId, externalId: ext.externalId } });

    if (existing) {
      const changed = existing.name !== name || existing.price !== price || existing.stock !== stock || existing.status !== status || existing.categoryId !== categoryId;
      if (!changed) {
        await this.prisma.product.update({ where: { id: existing.id }, data: { lastSyncedAt: now } });
        return 'skipped';
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.product.update({
          where: { id: existing.id },
          data: {
            name,
            price,
            stock,
            status,
            categoryId,
            externalVendorId: (await this.getShopId(job.integrationId)) ?? existing.externalVendorId,
            externalStatus: ext.statusName ?? null,
            shortDescription: ext.brief ? sanitizePlainText(ext.brief, { maxLength: 300 }) : existing.shortDescription,
            description: ext.description ? sanitizePlainText(ext.description, { maxLength: 5000, multiline: true }) : existing.description,
            weight: ext.weight ?? existing.weight,
            metadata: metadata as Prisma.InputJsonValue,
            lastSyncedAt: now,
            updatedById: null,
          },
        });
        if (existing.stock !== stock) {
          await tx.inventoryTransaction.create({
            data: {
              organizationId,
              productId: existing.id,
              type: 'SYNC',
              quantity: stock - existing.stock,
              balanceAfter: stock,
              reason: 'Stock updated from marketplace sync',
              referenceType: 'SyncJob',
              referenceId: job.id,
            },
          });
        }
      });
      await this.syncVariants(organizationId, existing.id, ext, price);
      return 'updated';
    }

    // New product: pick a SKU that is unique within the organization.
    let sku = ext.sku?.trim() ? ext.sku.trim().toUpperCase().slice(0, 64) : `BSL-${ext.externalId}`;
    const skuOwner = await this.prisma.product.findFirst({ where: { organizationId, sku }, select: { id: true } });
    if (skuOwner) sku = `BSL-${ext.externalId}`;

    try {
      const created = await this.prisma.product.create({
        data: {
          organizationId,
          categoryId,
          name,
          sku,
          shortDescription: ext.brief ? sanitizePlainText(ext.brief, { maxLength: 300 }) : null,
          description: ext.description ? sanitizePlainText(ext.description, { maxLength: 5000, multiline: true }) : null,
          price,
          stock,
          status,
          weight: ext.weight ?? null,
          externalId: ext.externalId,
          externalVendorId: await this.getShopId(job.integrationId),
          externalStatus: ext.statusName ?? null,
          lastSyncedAt: now,
          metadata: metadata as Prisma.InputJsonValue,
          inventoryTransactions: {
            create: {
              organizationId,
              type: 'SYNC',
              quantity: stock,
              balanceAfter: stock,
              reason: 'Imported from marketplace',
              referenceType: 'SyncJob',
              referenceId: job.id,
            },
          },
        },
      });
      await this.syncVariants(organizationId, created.id, ext, price);
      return 'created';
    } catch (err) {
      if (isUniqueViolation(err)) {
        // Concurrent sync created the same external product first — treat as skipped.
        return 'skipped';
      }
      throw err;
    }
  }

  private async getShopId(integrationId: string): Promise<string | null> {
    const row = await this.prisma.integration.findUnique({ where: { id: integrationId }, select: { externalShopId: true } });
    return row?.externalShopId ?? null;
  }

  private async syncVariants(organizationId: string, productId: string, ext: ExternalProduct, basePrice: bigint): Promise<void> {
    const variants = ext.variants ?? [];
    for (let i = 0; i < variants.length; i++) {
      const v = variants[i];
      const properties = v.properties.filter((p) => p.property || p.value);
      const label = properties.map((p) => `${p.property}: ${p.value}`).join(' / ') || `Variant ${i + 1}`;
      const externalId = v.externalId ?? `${ext.externalId}-${i + 1}`;
      let sku = v.sku?.trim() ? v.sku.trim().toUpperCase().slice(0, 64) : `BSL-${ext.externalId}-V${i + 1}`;
      const existing = await this.prisma.productVariant.findFirst({ where: { organizationId, productId, externalId } });
      if (existing) {
        await this.prisma.productVariant.update({
          where: { id: existing.id },
          data: { name: label, price: v.primaryPrice != null ? BigInt(v.primaryPrice) : null, stock: v.stock, attributes: properties as unknown as Prisma.InputJsonValue, isActive: true },
        });
        continue;
      }
      const skuOwner = await this.prisma.productVariant.findFirst({ where: { organizationId, sku }, select: { id: true } });
      if (skuOwner) sku = `BSL-${ext.externalId}-V${i + 1}`;
      try {
        await this.prisma.productVariant.create({
          data: {
            organizationId,
            productId,
            name: label.slice(0, 200),
            sku,
            price: v.primaryPrice != null ? BigInt(v.primaryPrice) : v.price != null ? BigInt(v.price) : null,
            stock: v.stock,
            attributes: properties as unknown as Prisma.InputJsonValue,
            externalId,
          },
        });
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
      }
    }
    void basePrice;
  }

  // -------------------------------------------------------------------------
  // Order synchronization
  // -------------------------------------------------------------------------

  private async syncOrders(
    job: { id: string; organizationId: string; integrationId: string },
    ctx: AdapterContext,
    counts: { created: number; updated: number; skipped: number; failed: number },
    settings: Prisma.JsonValue,
  ): Promise<number> {
    const adapter = this.registry.get(await this.getProvider(job.integrationId));
    const cfg = (settings && typeof settings === 'object' ? settings : {}) as Record<string, unknown>;
    const integration = await this.prisma.integration.findUnique({ where: { id: job.integrationId }, select: { lastOrdersSyncAt: true } });
    // Incremental by default: overlap the last sync by one hour to absorb clock skew and late edits.
    // `fullOrderSync: true` in settings disables the created_at filter.
    const createdSince = cfg.fullOrderSync === true || !integration?.lastOrdersSyncAt ? undefined : new Date(integration.lastOrdersSyncAt.getTime() - 60 * 60 * 1000);

    let cursor: string | null = null;
    const seenCursors = new Set<string>();
    let pages = 0;

    while (pages < this.maxPages) {
      const pageCursor: string | null = cursor;
      const result: ExternalOrderListResult = await this.withRetry(
        () => adapter.getOrders(ctx, { cursor: pageCursor, perPage: 30, createdSince }),
        async (err, attempt, delay) => {
          await this.log(job.id, job.organizationId, job.integrationId, 'WARN', `Rate limit / transient error on orders page ${pages + 1}; retrying (attempt ${attempt}, delay ${delay}ms): ${err.message}`);
        },
      );
      for (const ext of result.items) {
        try {
          const outcome = await this.upsertExternalOrder(job, ext);
          counts[outcome] += 1;
        } catch (err) {
          counts.failed += 1;
          await this.log(job.id, job.organizationId, job.integrationId, 'ERROR', `Failed to persist order ${ext.externalId}: ${errorMessage(err)}`, {}, { type: 'order', id: ext.externalId });
        }
      }
      pages += 1;
      cursor = result.nextCursor;
      await this.prisma.syncJob.update({
        where: { id: job.id },
        data: {
          processed: counts.created + counts.updated + counts.skipped + counts.failed,
          createdCount: counts.created,
          updatedCount: counts.updated,
          skippedCount: counts.skipped,
          failedCount: counts.failed,
          cursor,
        },
      });
      if (!cursor || seenCursors.has(cursor)) break;
      seenCursors.add(cursor);
    }
    return pages;
  }

  private readonly customerLocks = new Map<string, Promise<unknown>>();

  /** Serialises customer upserts per key within this process, then runs the normal find-or-create. */
  private async findOrCreateCustomerSerialized(organizationId: string, ext: ExternalOrder, key: string): Promise<string> {
    const previous = this.customerLocks.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(() => this.findOrCreateCustomer(organizationId, ext));
    this.customerLocks.set(key, run);
    try {
      return await run;
    } finally {
      if (this.customerLocks.get(key) === run) this.customerLocks.delete(key);
    }
  }

  private async findOrCreateCustomer(organizationId: string, ext: ExternalOrder): Promise<string> {
    const externalId = ext.customer.externalId ?? `basalam-guest:${ext.externalId}`;
    const byExternal = await this.prisma.customer.findFirst({ where: { organizationId, externalId } });
    if (byExternal) return byExternal.id;

    const name = sanitizePlainText(ext.customer.name, { maxLength: 160 }) || 'Marketplace customer';
    const phone = ext.customer.phone?.trim() || null;
    if (phone) {
      const byPhone = await this.prisma.customer.findFirst({ where: { organizationId, phone, externalId: null } });
      if (byPhone) {
        // A manually-created customer with the same phone: link the marketplace identity to it.
        await this.prisma.customer.update({ where: { id: byPhone.id }, data: { externalId, externalSource: 'BASALAM' } });
        return byPhone.id;
      }
    }
    try {
      const created = await this.prisma.customer.create({
        data: {
          organizationId,
          name,
          phone,
          city: ext.customer.city ?? null,
          address: ext.customer.address ?? null,
          postalCode: ext.customer.postalCode ?? null,
          externalId,
          externalSource: 'BASALAM',
        },
      });
      return created.id;
    } catch (err) {
      if (isUniqueViolation(err)) {
        const again = await this.prisma.customer.findFirst({ where: { organizationId, externalId } });
        if (again) return again.id;
      }
      throw err;
    }
  }

  private async upsertExternalOrder(job: { id: string; organizationId: string; integrationId: string }, ext: ExternalOrder): Promise<'created' | 'updated' | 'skipped'> {
    const organizationId = job.organizationId;
    const source = (await this.getProvider(job.integrationId)) as 'BASALAM';
    const customerKey = `${organizationId}:${ext.customer.externalId ?? 'guest'}:${ext.externalId}`;
    const customerId = await this.findOrCreateCustomerSerialized(organizationId, ext, customerKey);
    const items = ext.items.map((it) => ({
      name: sanitizePlainText(it.title, { maxLength: 200 }) || 'Item',
      sku: it.sku ?? null,
      unitPrice: BigInt(Math.max(0, Math.round(it.unitPrice))),
      quantity: Math.max(1, Math.round(it.quantity)),
      total: BigInt(Math.max(0, Math.round(it.total))),
      externalId: it.externalId ?? null,
      productExternalId: it.productExternalId ?? null,
      metadata: { variantExternalId: it.variantExternalId ?? null, variantProperties: it.variantProperties ?? [] },
    }));
    const subtotal = items.reduce((s, it) => s + it.total, 0n);
    const shipping = BigInt(Math.max(0, Math.round(ext.shippingCost ?? 0)));
    const total = subtotal + shipping;
    // Large marketplaces reuse a single customer identity across many parcels: serialise the
    // find-or-create per (organization, external customer id) so concurrent orders don't race.
    const incomingStatus = mapBasalamParcelStatus(ext.statusCode);
    const paid = !!ext.paidAt;
    const placedAt = ext.createdAt && ext.createdAt.getTime() > 0 ? ext.createdAt : this.now();

    // Resolve product links by external id (products may not be synced yet — link when available).
    const productIds = items.map((it) => it.productExternalId).filter((x): x is string => !!x);
    const productMap = new Map<string, { id: string; sku: string }>();
    if (productIds.length) {
      const products = await this.prisma.product.findMany({ where: { organizationId, externalId: { in: productIds } }, select: { id: true, externalId: true, sku: true } });
      for (const p of products) if (p.externalId) productMap.set(p.externalId, { id: p.id, sku: p.sku });
    }

    const existing = await this.prisma.order.findUnique({
      where: { organizationId_source_externalId: { organizationId, source, externalId: ext.externalId } },
      include: { items: true },
    });

    if (!existing) {
      try {
        await this.prisma.$transaction(async (tx) => {
          const order = await tx.order.create({
            data: {
              organizationId,
              orderNumber: `BSL-${ext.externalId}`,
              customerId,
              status: incomingStatus ?? 'PENDING',
              paymentStatus: paid ? 'PAID' : 'UNPAID',
              source,
              externalId: ext.externalId,
              externalStatus: ext.statusTitle || String(ext.statusCode),
              subtotal,
              shippingTotal: shipping,
              total,
              amountPaid: paid ? total : 0n,
              shippingMethod: ext.shippingMethod ?? null,
              shippingCity: ext.customer.city ?? null,
              shippingAddress: {
                name: ext.customer.name,
                phone: ext.customer.phone ?? null,
                city: ext.customer.city ?? null,
                address: ext.customer.address ?? null,
                postalCode: ext.customer.postalCode ?? null,
              },
              trackingCode: ext.trackingCode ?? null,
              placedAt,
              confirmedAt: incomingStatus && ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'REFUNDED'].includes(incomingStatus) ? placedAt : null,
              shippedAt: incomingStatus && ['SHIPPED', 'DELIVERED'].includes(incomingStatus) ? placedAt : null,
              deliveredAt: incomingStatus === 'DELIVERED' ? placedAt : null,
              cancelledAt: incomingStatus === 'CANCELLED' ? placedAt : null,
              metadata: { basalam: { parcelId: ext.externalId, statusCode: ext.statusCode, statusTitle: ext.statusTitle, estimateSendAt: ext.estimateSendAt?.toISOString() ?? null } },
              items: {
                create: items.map((it) => ({
                  organizationId,
                  productId: it.productExternalId ? (productMap.get(it.productExternalId)?.id ?? null) : null,
                  name: it.name,
                  sku: it.sku ?? (it.productExternalId ? productMap.get(it.productExternalId)?.sku ?? null : null),
                  unitPrice: it.unitPrice,
                  quantity: it.quantity,
                  total: it.total,
                  externalId: it.externalId,
                  metadata: it.metadata as Prisma.InputJsonValue,
                })),
              },
              statusHistory: {
                create: { organizationId, toStatus: incomingStatus ?? 'PENDING', note: `Imported from marketplace (${ext.statusTitle || ext.statusCode})` },
              },
            },
          });
          if (paid) {
            await tx.payment.create({
              data: { organizationId, orderId: order.id, amount: total, method: 'ONLINE', status: 'PAID', reference: `basalam:${ext.externalId}`, paidAt: ext.paidAt ?? placedAt },
            });
          }
        });
      } catch (err) {
        if (isUniqueViolation(err)) return 'skipped';
        throw err;
      }
      await this.recomputeCustomerStats(organizationId, customerId);
      await this.prisma.notification.create({
        data: {
          organizationId,
          type: 'ORDER_CREATED',
          title: 'سفارش جدید از بازارگاه',
          body: `سفارش ${ext.orderNumber} از باسلام دریافت شد.`,
          link: `/orders`,
          metadata: { externalId: ext.externalId, source },
        },
      }).catch(() => undefined);
      return 'created';
    }

    const nextStatus = resolveSyncedOrderStatus(existing.status as OrderStatusValue, incomingStatus);
    const externalLabel = ext.statusTitle || String(ext.statusCode);
    const itemsChanged =
      existing.items.length !== items.length ||
      existing.items.some((row, i) => row.externalId !== items[i]?.externalId || row.quantity !== items[i]?.quantity || row.unitPrice !== items[i]?.unitPrice);
    const changed =
      nextStatus !== existing.status ||
      existing.externalStatus !== externalLabel ||
      existing.subtotal !== subtotal ||
      existing.shippingTotal !== shipping ||
      existing.total !== total ||
      existing.customerId !== customerId ||
      existing.trackingCode !== (ext.trackingCode ?? null) ||
      (paid && existing.paymentStatus !== 'PAID') ||
      itemsChanged;

    if (!changed) return 'skipped';

    const statusChanged = nextStatus !== existing.status;
    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: existing.id },
        data: {
          customerId,
          status: nextStatus,
          externalStatus: externalLabel,
          subtotal,
          shippingTotal: shipping,
          total,
          paymentStatus: paid ? 'PAID' : existing.paymentStatus,
          amountPaid: paid && existing.amountPaid < total ? total : existing.amountPaid,
          shippingMethod: ext.shippingMethod ?? existing.shippingMethod,
          trackingCode: ext.trackingCode ?? existing.trackingCode,
          metadata: { basalam: { parcelId: ext.externalId, statusCode: ext.statusCode, statusTitle: ext.statusTitle, estimateSendAt: ext.estimateSendAt?.toISOString() ?? null } },
          ...(nextStatus === 'CONFIRMED' && !existing.confirmedAt ? { confirmedAt: this.now() } : {}),
          ...(nextStatus === 'SHIPPED' && !existing.shippedAt ? { shippedAt: this.now() } : {}),
          ...(nextStatus === 'DELIVERED' && !existing.deliveredAt ? { deliveredAt: this.now() } : {}),
          ...(nextStatus === 'CANCELLED' && !existing.cancelledAt ? { cancelledAt: this.now() } : {}),
        },
      });
      if (itemsChanged) {
        await tx.orderItem.deleteMany({ where: { orderId: existing.id } });
        await tx.orderItem.createMany({
          data: items.map((it) => ({
            organizationId,
            orderId: existing.id,
            productId: it.productExternalId ? (productMap.get(it.productExternalId)?.id ?? null) : null,
            name: it.name,
            sku: it.sku ?? (it.productExternalId ? productMap.get(it.productExternalId)?.sku ?? null : null),
            unitPrice: it.unitPrice,
            quantity: it.quantity,
            total: it.total,
            externalId: it.externalId,
            metadata: it.metadata as Prisma.InputJsonValue,
          })),
        });
      }
      if (statusChanged) {
        await tx.orderStatusHistory.create({
          data: { organizationId, orderId: existing.id, fromStatus: existing.status, toStatus: nextStatus, note: `Synced from marketplace (${externalLabel})` },
        });
      }
      if (paid && existing.paymentStatus !== 'PAID') {
        const existingPayment = await tx.payment.findFirst({ where: { orderId: existing.id, status: 'PAID' } });
        if (!existingPayment) {
          await tx.payment.create({ data: { organizationId, orderId: existing.id, amount: total, method: 'ONLINE', status: 'PAID', reference: `basalam:${ext.externalId}`, paidAt: ext.paidAt ?? this.now() } });
        }
      }
    });
    if (statusChanged) {
      await this.prisma.notification.create({
        data: {
          organizationId,
          type: 'ORDER_STATUS_CHANGED',
          title: 'تغییر وضعیت سفارش بازارگاه',
          body: `وضعیت سفارش ${ext.orderNumber} از ${existing.status} به ${nextStatus} تغییر کرد.`,
          link: `/orders/${existing.id}`,
          metadata: { orderId: existing.id, from: existing.status, to: nextStatus },
        },
      }).catch(() => undefined);
    }
    await this.recomputeCustomerStats(organizationId, customerId);
    if (existing.customerId && existing.customerId !== customerId) await this.recomputeCustomerStats(organizationId, existing.customerId);
    return 'updated';
  }

  /** Recomputes denormalised customer stats with a database aggregate. */
  async recomputeCustomerStats(organizationId: string, customerId: string): Promise<void> {
    const agg = await this.prisma.order.aggregate({
      where: { organizationId, customerId, status: { notIn: ['CANCELLED', 'REFUNDED'] } },
      _sum: { total: true },
      _count: { _all: true },
      _max: { placedAt: true },
    });
    await this.prisma.customer.update({
      where: { id: customerId },
      data: {
        totalSpent: agg._sum.total ?? 0n,
        orderCount: agg._count._all,
        lastOrderAt: agg._max.placedAt ?? null,
      },
    });
  }

  // -------------------------------------------------------------------------
  // Outbound actions
  // -------------------------------------------------------------------------

  private async contextForIntegration(organizationId: string, integrationId: string): Promise<{ ctx: AdapterContext; integration: { id: string; organizationId: string; provider: IntegrationProviderName; externalShopId: string | null; authMode: string; credential: { ciphertext: string; iv: string; authTag: string; expiresAt: Date | null } | null } }> {
    const integration = await this.prisma.integration.findFirst({ where: { id: integrationId, organizationId, deletedAt: null }, include: { credential: true } });
    if (!integration) throw new IntegrationError('Integration not found', 'NOT_FOUND');
    if (integration.status !== 'CONNECTED') throw new IntegrationError('Integration is not connected', 'VALIDATION');
    const ctx = await this.buildContext(integration);
    return { ctx, integration };
  }

  /**
   * Creates or updates the product on the connected marketplace.
   * Returns `{ action: 'created' | 'updated', externalId }`.
   */
  async pushProduct(organizationId: string, productId: string): Promise<{ action: 'created' | 'updated'; externalId: string }> {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, organizationId, deletedAt: null },
      include: { category: true, variants: { where: { deletedAt: null } } },
    });
    if (!product) throw new IntegrationError('Product not found', 'NOT_FOUND');
    const integration = await this.prisma.integration.findFirst({ where: { organizationId, deletedAt: null, status: 'CONNECTED' } });
    if (!integration) throw new IntegrationError('No connected integration for this organization', 'VALIDATION');
    const adapter = this.registry.get(integration.provider as IntegrationProviderName);
    if (!adapter.createProduct || !adapter.updateProduct) throw new IntegrationError('Provider does not support product push', 'UNSUPPORTED');
    const { ctx } = await this.contextForIntegration(organizationId, integration.id);

    const input = {
      title: product.name,
      price: Number(product.price),
      stock: product.stock,
      sku: product.sku,
      brief: product.shortDescription ?? undefined,
      description: product.description ?? undefined,
      weight: product.weight ?? undefined,
      packageWeight: product.weight ? product.weight + 100 : 500,
      preparationDays: 3,
      published: product.status === 'ACTIVE',
      categoryExternalId: product.category?.externalId ?? undefined,
      variants: product.variants.length
        ? product.variants.map((v) => ({
            primaryPrice: Number(v.price ?? product.price),
            stock: v.stock,
            sku: v.sku,
            properties: Array.isArray(v.attributes) ? (v.attributes as unknown as { property: string; value: string }[]) : [],
          }))
        : undefined,
    };

    if (product.externalId) {
      const updated = await this.withRetry(() => adapter.updateProduct!(ctx, product.externalId!, input));
      await this.prisma.product.update({
        where: { id: product.id },
        data: { lastSyncedAt: this.now(), externalStatus: updated.statusName ?? null, externalVendorId: integration.externalShopId },
      });
      return { action: 'updated', externalId: product.externalId };
    }
    if (!product.category?.externalId) {
      throw new IntegrationError('Product category is not mapped to a marketplace category. Sync categories first or pick a category imported from the marketplace.', 'VALIDATION');
    }
    const created = await this.withRetry(() => adapter.createProduct!(ctx, input));
    await this.prisma.product.update({
      where: { id: product.id },
      data: {
        externalId: created.externalId,
        externalVendorId: integration.externalShopId,
        externalStatus: created.statusName ?? null,
        lastSyncedAt: this.now(),
        metadata: { ...(typeof product.metadata === 'object' && product.metadata ? (product.metadata as object) : {}), basalam: { externalId: created.externalId, statusName: created.statusName ?? null, statusValue: created.statusValue ?? null } },
      },
    });
    return { action: 'created', externalId: created.externalId };
  }

  /**
   * Pushes a local order status change to the marketplace where the API supports it.
   * Basalam supports: CONFIRMED → set-preparation, SHIPPED → set-posted(shipping_method, tracking_code?).
   */
  async pushOrderStatus(organizationId: string, orderId: string, toStatus: OrderStatusValue, opts: { trackingCode?: string; shippingMethod?: string } = {}): Promise<{ pushed: boolean; reason?: string }> {
    const order = await this.prisma.order.findFirst({ where: { id: orderId, organizationId } });
    if (!order) throw new IntegrationError('Order not found', 'NOT_FOUND');
    if (order.source === 'MANUAL' || !order.externalId) return { pushed: false, reason: 'Order is not linked to a marketplace' };
    const integration = await this.prisma.integration.findFirst({ where: { organizationId, provider: order.source as IntegrationProviderName, deletedAt: null } });
    if (!integration || integration.status !== 'CONNECTED') return { pushed: false, reason: 'Integration is not connected' };
    const adapter = this.registry.get(integration.provider as IntegrationProviderName);
    const { ctx } = await this.contextForIntegration(organizationId, integration.id);

    if (toStatus === 'CONFIRMED' && adapter.markOrderPreparing) {
      await this.withRetry(() => adapter.markOrderPreparing!(ctx, order.externalId!));
      return { pushed: true };
    }
    if (toStatus === 'SHIPPED' && adapter.markOrderShipped) {
      if (!opts.shippingMethod) throw new IntegrationError('shippingMethod is required to register shipment on the marketplace', 'VALIDATION');
      await this.withRetry(() => adapter.markOrderShipped!(ctx, order.externalId!, { trackingCode: opts.trackingCode, shippingMethod: opts.shippingMethod }));
      return { pushed: true };
    }
    return { pushed: false, reason: `The marketplace API does not support pushing status ${toStatus}` };
  }
}
