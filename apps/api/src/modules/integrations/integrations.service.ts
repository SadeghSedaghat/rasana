import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { IntegrationProvider, Prisma } from '@prisma/client';
import { BasalamAdapter, BASALAM_SCOPES, IntegrationProviderName, MapAdapterRegistry, randomToken, sha256Hex, SyncEngine, SyncJobPayload } from '@rasana/shared';
import { APP_ENV, AppEnv } from '../../common/config/env';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QueueService } from '../../common/queue/queue.service';
import { AppException } from '../../common/utils/app-exception';
import { NotificationsService } from '../notifications/notifications.service';

export interface Actor {
  userId: string;
  email: string;
  ip?: string | null;
  userAgent?: string | null;
}

const OAUTH_STATE_TTL_MINUTES = 10;

@Injectable()
export class IntegrationsService implements OnModuleInit {
  readonly registry: MapAdapterRegistry;
  readonly engine: SyncEngine;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly queue: QueueService,
    private readonly notifications: NotificationsService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {
    const adapters = [new BasalamAdapter({ apiBaseUrl: env.basalam.apiBaseUrl, authBaseUrl: env.basalam.authBaseUrl, ssoBaseUrl: env.basalam.ssoBaseUrl })];
    this.registry = new MapAdapterRegistry(adapters);
    this.engine = new SyncEngine({
      prisma: this.prisma,
      registry: this.registry,
      encryptionKey: parseKey(env.encryptionKeyRaw),
      clientCredentials: env.basalam.clientId && env.basalam.clientSecret ? { BASALAM: { clientId: env.basalam.clientId, clientSecret: env.basalam.clientSecret } } : undefined,
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
    });
  }

  onModuleInit(): void {
    // Validate the encryption key at startup so a misconfigured deployment fails fast.
    parseKey(this.env.encryptionKeyRaw);
  }

  // -------------------------------------------------------------------------
  // Catalogue & listing
  // -------------------------------------------------------------------------

  listProviders() {
    return this.registry.list().map((a) => ({
      provider: a.provider,
      displayName: a.displayName,
      capabilities: a.capabilities,
      oauthConfigured: this.oauthConfigured(a.provider),
    }));
  }

  private oauthConfigured(provider: IntegrationProviderName): boolean {
    if (provider === 'BASALAM') return !!(this.env.basalam.clientId && this.env.basalam.clientSecret);
    return false;
  }

  private toPublicIntegration(row: IntegrationRow) {
    return {
      id: row.id,
      provider: row.provider,
      name: row.name,
      authMode: row.authMode,
      status: row.status,
      externalAccountId: row.externalAccountId,
      externalShopId: row.externalShopId,
      externalShopName: row.externalShopName,
      scopes: row.scopes,
      settings: row.settings,
      lastSyncAt: row.lastSyncAt,
      lastProductsSyncAt: row.lastProductsSyncAt,
      lastOrdersSyncAt: row.lastOrdersSyncAt,
      lastError: row.lastError,
      lastErrorAt: row.lastErrorAt,
      connectedAt: row.connectedAt,
      createdAt: row.createdAt,
      credential: row.credential ? { expiresAt: row.credential.expiresAt, lastRefreshedAt: row.credential.lastRefreshedAt, hasRefreshToken: row.authMode === 'OAUTH' } : null,
      counts: row._count ? { syncJobs: row._count.syncJobs, logs: row._count.syncLogs } : undefined,
    };
  }

  async list(organizationId: string) {
    const rows = await this.prisma.integration.findMany({
      where: { organizationId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { credential: { select: { expiresAt: true, lastRefreshedAt: true } }, _count: { select: { syncJobs: true, syncLogs: true } } },
    });
    const providers = this.listProviders();
    const connected = rows.filter((r) => r.status === 'CONNECTED').length;
    return {
      providers,
      integrations: rows.map((r) => this.toPublicIntegration(r)),
      health: {
        connected,
        errored: rows.filter((r) => r.status === 'ERROR').length,
        pending: rows.filter((r) => r.status === 'PENDING_AUTH').length,
        queue: await this.queue.queueHealth(),
      },
    };
  }

  async get(organizationId: string, id: string) {
    const row = await this.prisma.integration.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: { credential: { select: { expiresAt: true, lastRefreshedAt: true } }, _count: { select: { syncJobs: true, syncLogs: true } } },
    });
    if (!row) throw AppException.notFound('INTEGRATION_NOT_FOUND', 'Integration not found');
    const adapter = this.registry.get(row.provider);
    return { ...this.toPublicIntegration(row), capabilities: adapter.capabilities };
  }

  // -------------------------------------------------------------------------
  // OAuth2 Authorization Code flow (Basalam documents no PKCE → no PKCE params sent)
  // -------------------------------------------------------------------------

  private async upsertIntegration(organizationId: string, provider: IntegrationProviderName, authMode: 'OAUTH' | 'PERSONAL_TOKEN', actor: Actor) {
    const existing = await this.prisma.integration.findUnique({ where: { organizationId_provider: { organizationId, provider: provider as IntegrationProvider } } });
    if (existing && !existing.deletedAt) return existing;
    if (existing) {
      return this.prisma.integration.update({ where: { id: existing.id }, data: { deletedAt: null, authMode, status: 'PENDING_AUTH', lastError: null, lastErrorAt: null, connectedById: actor.userId } });
    }
    return this.prisma.integration.create({ data: { organizationId, provider: provider as IntegrationProvider, name: this.registry.get(provider).displayName, authMode, status: 'PENDING_AUTH', connectedById: actor.userId } });
  }

  async startOAuth(organizationId: string, actor: Actor): Promise<{ authorizationUrl: string; state: string; expiresAt: Date }> {
    const provider: IntegrationProviderName = 'BASALAM';
    if (!this.oauthConfigured(provider)) {
      throw AppException.badRequest('OAUTH_NOT_CONFIGURED', 'Basalam OAuth client credentials (BASALAM_CLIENT_ID / BASALAM_CLIENT_SECRET) are not configured on the server. Use a Personal Access Token instead.');
    }
    const adapter = this.registry.get(provider);
    const integration = await this.upsertIntegration(organizationId, provider, 'OAUTH', actor);
    const state = randomToken(32);
    const redirectUri = this.env.basalam.redirectUri;
    await this.prisma.oAuthState.create({
      data: { organizationId, userId: actor.userId, integrationId: integration.id, provider: provider as IntegrationProvider, stateHash: sha256Hex(state), redirectUri, expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MINUTES * 60_000) },
    });
    const authorizationUrl = adapter.getAuthorizationUrl!({
      clientId: this.env.basalam.clientId!,
      redirectUri,
      state,
      scopes: [...BASALAM_SCOPES],
    });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'integration.oauth_started', entityType: 'Integration', entityId: integration.id, metadata: { provider }, ip: actor.ip, userAgent: actor.userAgent });
    return { authorizationUrl, state, expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MINUTES * 60_000) };
  }

  /**
   * Handles the OAuth callback. State is single-use, bound to the initiating user + organization,
   * and expires after 10 minutes. The authorization code is exchanged server-side only.
   */
  async completeOAuth(query: { code?: string; state?: string; error?: string }, actor: Actor): Promise<{ integrationId: string; organizationId: string; shopName?: string; displayName: string }> {
    if (query.error) throw AppException.badRequest('OAUTH_DENIED', 'Access was not granted on Basalam');
    if (!query.code || !query.state) throw AppException.badRequest('INVALID_OAUTH_CALLBACK', 'Missing authorization code or state');
    const stateHash = sha256Hex(query.state);
    const record = await this.prisma.oAuthState.findUnique({ where: { stateHash } });
    if (!record || record.consumedAt || record.expiresAt.getTime() < Date.now()) throw AppException.badRequest('INVALID_STATE', 'Authorization state is invalid or has expired. Please start the connection again.');
    if (record.userId !== actor.userId) throw AppException.forbidden('STATE_USER_MISMATCH', 'Authorization state does not belong to the signed-in user');
    // Single-use: consume atomically.
    const consumed = await this.prisma.oAuthState.updateMany({ where: { id: record.id, consumedAt: null }, data: { consumedAt: new Date() } });
    if (consumed.count !== 1) throw AppException.badRequest('INVALID_STATE', 'Authorization state has already been used');

    const provider = record.provider as IntegrationProviderName;
    const adapter = this.registry.get(provider);
    if (!adapter.exchangeCodeForTokens || !this.oauthConfigured(provider)) throw AppException.badRequest('OAUTH_NOT_CONFIGURED', 'OAuth is not configured');
    try {
      const tokens = await adapter.exchangeCodeForTokens({
        clientId: this.env.basalam.clientId!,
        clientSecret: this.env.basalam.clientSecret!,
        redirectUri: record.redirectUri,
        code: query.code,
      });
      const account = await this.engine.authenticateAndStore(record.integrationId, record.organizationId, tokens);
      await this.prisma.integration.update({ where: { id: record.integrationId }, data: { connectedById: actor.userId } });
      await this.audit.record({ organizationId: record.organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'integration.connected', entityType: 'Integration', entityId: record.integrationId, metadata: { provider, authMode: 'OAUTH', shopName: account.shopName }, ip: actor.ip, userAgent: actor.userAgent });
      await this.notifications.notifyOrg(record.organizationId, 'INTEGRATION_CONNECTED', 'اتصال به باسلام برقرار شد', `غرفه «${account.shopName ?? account.displayName}» با موفقیت متصل شد.`, '/integrations', { integrationId: record.integrationId, provider });
      return { integrationId: record.integrationId, organizationId: record.organizationId, shopName: account.shopName, displayName: account.displayName };
    } catch (err) {
      await this.prisma.integration.update({ where: { id: record.integrationId }, data: { status: 'ERROR', lastError: String((err as Error).message).slice(0, 500), lastErrorAt: new Date() } }).catch(() => undefined);
      throw AppException.badRequest('OAUTH_EXCHANGE_FAILED', `Could not complete the Basalam connection: ${(err as Error).message}`);
    }
  }

  // -------------------------------------------------------------------------
  // Personal Access Token mode (documented Basalam auth method)
  // -------------------------------------------------------------------------

  async connectWithToken(organizationId: string, token: string, actor: Actor) {
    const clean = token.trim();
    if (clean.length < 20 || clean.length > 4096 || /\s/.test(clean)) throw AppException.badRequest('INVALID_TOKEN', 'Personal access token format is invalid');
    const provider: IntegrationProviderName = 'BASALAM';
    const adapter = this.registry.get(provider);
    const integration = await this.upsertIntegration(organizationId, provider, 'PERSONAL_TOKEN', actor);
    let account;
    try {
      account = await adapter.authenticate({ accessToken: clean });
    } catch (err) {
      await this.prisma.integration.update({ where: { id: integration.id }, data: { status: 'ERROR', lastError: String((err as Error).message).slice(0, 500), lastErrorAt: new Date() } });
      throw AppException.badRequest('TOKEN_REJECTED', `Basalam rejected the token: ${(err as Error).message}`);
    }
    if (!account.externalShopId) {
      throw AppException.badRequest('NO_VENDOR', 'This Basalam account has no store (vendor). Product and order APIs require a vendor.');
    }
    await this.engine.saveCredential(integration.id, organizationId, { accessToken: clean, tokenType: 'Bearer', expiresAt: null });
    const updated = await this.prisma.integration.update({
      where: { id: integration.id },
      data: { status: 'CONNECTED', authMode: 'PERSONAL_TOKEN', externalAccountId: account.externalAccountId, externalShopId: account.externalShopId, externalShopName: account.shopName ?? account.displayName, connectedById: actor.userId, connectedAt: new Date(), lastError: null, lastErrorAt: null, scopes: [...BASALAM_SCOPES] },
    });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'integration.connected', entityType: 'Integration', entityId: integration.id, metadata: { provider, authMode: 'PERSONAL_TOKEN', shopName: updated.externalShopName }, ip: actor.ip, userAgent: actor.userAgent });
    await this.notifications.notifyOrg(organizationId, 'INTEGRATION_CONNECTED', 'اتصال به باسلام برقرار شد', `غرفه «${updated.externalShopName}» با موفقیت متصل شد.`, '/integrations', { integrationId: integration.id, provider });
    return this.get(organizationId, integration.id);
  }

  async testConnection(organizationId: string, id: string) {
    await this.assertExists(organizationId, id);
    return this.engine.testConnection(id);
  }

  async updateSettings(organizationId: string, id: string, settings: { autoSync?: boolean; syncIntervalMinutes?: number; fullOrderSync?: boolean }, actor: Actor) {
    const integration = await this.assertExists(organizationId, id);
    const current = (integration.settings && typeof integration.settings === 'object' ? integration.settings : {}) as Record<string, unknown>;
    const next = { ...current, ...settings };
    if (settings.syncIntervalMinutes !== undefined) next.syncIntervalMinutes = Math.max(5, Math.min(1440, settings.syncIntervalMinutes));
    const updated = await this.prisma.integration.update({ where: { id }, data: { settings: next as Prisma.InputJsonValue } });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'integration.settings_updated', entityType: 'Integration', entityId: id, metadata: settings as Record<string, unknown>, ip: actor.ip, userAgent: actor.userAgent });
    return this.get(organizationId, updated.id);
  }

  /**
   * Disconnects locally: deletes the encrypted credential row and marks the integration DISCONNECTED.
   * Basalam has no documented revocation endpoint, so `revokeCredentials` is intentionally not called
   * (the UI states this explicitly).
   */
  async disconnect(organizationId: string, id: string, actor: Actor) {
    const integration = await this.assertExists(organizationId, id);
    await this.prisma.$transaction([
      this.prisma.integrationCredential.deleteMany({ where: { integrationId: id, organizationId } }),
      this.prisma.integration.update({ where: { id }, data: { status: 'DISCONNECTED', externalAccountId: null, externalShopId: null, externalShopName: null, connectedAt: null, lastError: null, lastErrorAt: null } }),
      this.prisma.oAuthState.updateMany({ where: { integrationId: id, consumedAt: null }, data: { consumedAt: new Date() } }),
    ]);
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'integration.disconnected', entityType: 'Integration', entityId: id, metadata: { provider: integration.provider, remoteRevoked: false }, ip: actor.ip, userAgent: actor.userAgent });
    return this.get(organizationId, id);
  }

  // -------------------------------------------------------------------------
  // Sync orchestration (idempotent enqueue)
  // -------------------------------------------------------------------------

  async triggerSync(organizationId: string, id: string, type: 'PRODUCTS' | 'ORDERS' | 'FULL', actor: Actor, trigger: SyncJobPayload['trigger'] = 'MANUAL') {
    const integration = await this.assertExists(organizationId, id);
    if (integration.status !== 'CONNECTED' || !integration.credential) throw AppException.badRequest('INTEGRATION_NOT_CONNECTED', 'Connect the integration before syncing');

    // Database-level idempotency: the partial unique index allows only one QUEUED/RUNNING job per integration+type.
    try {
      const job = await this.prisma.syncJob.create({
        data: { organizationId, integrationId: id, type, trigger, idempotencyKey: `${trigger.toLowerCase()}:${id}:${type}:${Date.now()}` },
      });
      const bullJobId = await this.queue.enqueueSync({ syncJobId: job.id, organizationId, integrationId: id, type, trigger });
      const updated = await this.prisma.syncJob.update({ where: { id: job.id }, data: { bullJobId: bullJobId ?? undefined } });
      await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'integration.sync_triggered', entityType: 'SyncJob', entityId: job.id, metadata: { integrationId: id, type, trigger, queued: !!bullJobId }, ip: actor.ip, userAgent: actor.userAgent });
      return { ...this.toPublicJob(updated), queued: !!bullJobId };
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        const active = await this.prisma.syncJob.findFirst({ where: { integrationId: id, type, status: { in: ['QUEUED', 'RUNNING'] } }, orderBy: { createdAt: 'desc' } });
        if (active) return { ...this.toPublicJob(active), queued: false, alreadyRunning: true };
        throw AppException.conflict('SYNC_ALREADY_RUNNING', 'A synchronization is already in progress for this integration');
      }
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Sync jobs / logs (read + retry/cancel)
  // -------------------------------------------------------------------------

  private toPublicJob(job: JobRow) {
    return {
      id: job.id,
      integrationId: job.integrationId,
      type: job.type,
      status: job.status,
      trigger: job.trigger,
      progress: job.progress,
      processed: job.processed,
      createdCount: job.createdCount,
      updatedCount: job.updatedCount,
      skippedCount: job.skippedCount,
      failedCount: job.failedCount,
      errorMessage: job.errorMessage,
      attempts: job.attempts,
      cursor: job.cursor,
      queuedAt: job.queuedAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    };
  }

  async listJobs(organizationId: string, integrationId: string | null, query: { page?: number; perPage?: number; status?: string }) {
    const page = Math.max(1, Number(query.page) || 1);
    const perPage = Math.min(50, Math.max(1, Number(query.perPage) || 10));
    const where: Prisma.SyncJobWhereInput = { organizationId, ...(integrationId ? { integrationId } : {}) };
    if (query.status) where.status = query.status as Prisma.EnumSyncJobStatusFilter['equals'];
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.syncJob.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * perPage, take: perPage }),
      this.prisma.syncJob.count({ where }),
    ]);
    return { items: rows.map((j) => this.toPublicJob(j)), meta: { page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) } };
  }

  async listLogs(organizationId: string, query: { page?: number; perPage?: number; syncJobId?: string; integrationId?: string; level?: string }) {
    const page = Math.max(1, Number(query.page) || 1);
    const perPage = Math.min(100, Math.max(1, Number(query.perPage) || 20));
    const where: Prisma.SyncLogWhereInput = { organizationId };
    if (query.syncJobId) where.syncJobId = query.syncJobId;
    if (query.integrationId) where.integrationId = query.integrationId;
    if (query.level) where.level = query.level as Prisma.EnumSyncLogLevelFilter['equals'];
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.syncLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * perPage, take: perPage }),
      this.prisma.syncLog.count({ where }),
    ]);
    return {
      items: rows.map((l) => ({ id: l.id, syncJobId: l.syncJobId, integrationId: l.integrationId, level: l.level, message: l.message, context: l.context, entityType: l.entityType, entityId: l.entityId, createdAt: l.createdAt })),
      meta: { page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) },
    };
  }

  async retryJob(organizationId: string, jobId: string, actor: Actor) {
    const job = await this.prisma.syncJob.findFirst({ where: { id: jobId, organizationId } });
    if (!job) throw AppException.notFound('SYNC_JOB_NOT_FOUND', 'Sync job not found');
    if (!['FAILED', 'PARTIALLY_COMPLETED', 'CANCELLED'].includes(job.status)) throw AppException.badRequest('SYNC_JOB_NOT_RETRYABLE', 'Only failed, partially completed or cancelled jobs can be retried');
    const integration = await this.prisma.integration.findFirst({ where: { id: job.integrationId, organizationId, deletedAt: null } });
    // ERROR integrations may be retried (e.g. a transient outage or a re-enabled token); credentials must still exist.
    if (!integration || !['CONNECTED', 'ERROR'].includes(integration.status)) throw AppException.badRequest('INTEGRATION_NOT_CONNECTED', 'Connect the integration before retrying');
    // Re-queue the same job row (idempotent: the engine resets counters on the next run).
    try {
      const updated = await this.prisma.syncJob.update({ where: { id: job.id }, data: { status: 'QUEUED', errorMessage: null, progress: 0, processed: 0, createdCount: 0, updatedCount: 0, skippedCount: 0, failedCount: 0, cursor: null, startedAt: null, finishedAt: null, trigger: 'MANUAL' } });
      const bullJobId = await this.queue.enqueueSync({ syncJobId: job.id, organizationId, integrationId: job.integrationId, type: job.type, trigger: 'MANUAL' });
      await this.prisma.syncJob.update({ where: { id: job.id }, data: { bullJobId: bullJobId ?? undefined } });
      await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'integration.sync_retried', entityType: 'SyncJob', entityId: job.id, metadata: { integrationId: job.integrationId, type: job.type }, ip: actor.ip, userAgent: actor.userAgent });
      return { ...this.toPublicJob(updated), queued: !!bullJobId };
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw AppException.conflict('SYNC_ALREADY_RUNNING', 'A synchronization of this type is already in progress');
      throw err;
    }
  }

  async cancelJob(organizationId: string, jobId: string, actor: Actor) {
    const job = await this.prisma.syncJob.findFirst({ where: { id: jobId, organizationId } });
    if (!job) throw AppException.notFound('SYNC_JOB_NOT_FOUND', 'Sync job not found');
    if (job.status !== 'QUEUED') throw AppException.badRequest('SYNC_JOB_NOT_CANCELLABLE', 'Only queued jobs can be cancelled');
    const updated = await this.prisma.syncJob.update({ where: { id: job.id }, data: { status: 'CANCELLED', finishedAt: new Date(), errorMessage: 'Cancelled by user' } });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'integration.sync_cancelled', entityType: 'SyncJob', entityId: job.id, metadata: { integrationId: job.integrationId }, ip: actor.ip, userAgent: actor.userAgent });
    return this.toPublicJob(updated);
  }

  async pushOrderStatus(organizationId: string, orderId: string, toStatus: Parameters<SyncEngine['pushOrderStatus']>[2], opts: { trackingCode?: string; shippingMethod?: string }) {
    return this.engine.pushOrderStatus(organizationId, orderId, toStatus, opts);
  }

  async pushProduct(organizationId: string, productId: string, actor: Actor) {
    const integration = await this.prisma.integration.findFirst({ where: { organizationId, deletedAt: null, status: 'CONNECTED' } });
    if (!integration) throw AppException.badRequest('INTEGRATION_NOT_CONNECTED', 'Connect a marketplace integration before pushing products');
    try {
      const result = await this.engine.pushProduct(organizationId, productId);
      await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: `product.pushed_to_${integration.provider.toLowerCase()}`, entityType: 'Product', entityId: productId, metadata: { action: result.action, externalId: result.externalId }, ip: actor.ip, userAgent: actor.userAgent });
      return result;
    } catch (err) {
      const message = (err as Error).message || 'Marketplace rejected the product';
      throw AppException.badRequest('MARKETPLACE_PUSH_FAILED', `Could not push the product to the marketplace: ${message}`);
    }
  }

  private async assertExists(organizationId: string, id: string) {
    const row = await this.prisma.integration.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: { credential: { select: { ciphertext: true, iv: true, authTag: true, expiresAt: true, lastRefreshedAt: true } } },
    });
    if (!row) throw AppException.notFound('INTEGRATION_NOT_FOUND', 'Integration not found');
    return row;
  }
}

interface JobRow {
  id: string;
  integrationId: string;
  type: string;
  status: string;
  trigger: string;
  progress: number;
  processed: number;
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedCount: number;
  errorMessage: string | null;
  attempts: number;
  cursor: string | null;
  queuedAt: Date;
  startedAt: Date | null;
  finishedAt: Date | null;
}

interface IntegrationRow {
  id: string;
  organizationId: string;
  provider: IntegrationProviderName;
  name: string;
  authMode: string;
  status: string;
  externalAccountId: string | null;
  externalShopId: string | null;
  externalShopName: string | null;
  scopes: string[];
  settings: Prisma.JsonValue;
  lastSyncAt: Date | null;
  lastProductsSyncAt: Date | null;
  lastOrdersSyncAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  connectedAt: Date | null;
  createdAt: Date;
  credential: { expiresAt: Date | null; lastRefreshedAt: Date | null } | null;
  _count?: { syncJobs: number; syncLogs: number };
}

import { parseEncryptionKey as parseKey } from '@rasana/shared';
