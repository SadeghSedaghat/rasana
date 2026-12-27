import type { PrismaClient } from '@prisma/client';
import type { Queue } from 'bullmq';
import { JOB_NAMES, LoggerLike, SyncJobPayload } from '@rasana/shared';

export interface ScheduledSyncDeps {
  prisma: PrismaClient;
  syncQueue: Queue;
  logger: LoggerLike;
  now?: () => Date;
}

/**
 * Runs every `SCHEDULED_SYNC_CRON` tick: finds connected integrations whose settings
 * enable automatic sync and whose per-integration interval has elapsed, then enqueues a FULL sync.
 *
 * The partial unique index `SyncJob_one_active_per_type` guarantees that a queued/running job
 * is never duplicated for the same integration + type, so overlapping ticks are safe.
 */
export async function handleScheduledSyncTick(deps: ScheduledSyncDeps): Promise<{ enqueued: number; skipped: number }> {
  const now = deps.now?.() ?? new Date();
  const integrations = await deps.prisma.integration.findMany({
    where: { status: 'CONNECTED', deletedAt: null },
    select: { id: true, organizationId: true, settings: true, lastSyncAt: true },
  });

  let enqueued = 0;
  let skipped = 0;
  for (const integration of integrations) {
    const settings = (integration.settings && typeof integration.settings === 'object' ? integration.settings : {}) as Record<string, unknown>;
    const autoSync = settings.autoSync !== false; // enabled by default once connected
    const intervalMinutes = Math.max(5, Number(settings.syncIntervalMinutes ?? 60) || 60);
    if (!autoSync) {
      skipped += 1;
      continue;
    }
    if (integration.lastSyncAt && now.getTime() - integration.lastSyncAt.getTime() < intervalMinutes * 60_000) {
      skipped += 1;
      continue;
    }
    try {
      const job = await deps.prisma.syncJob.create({
        // status defaults to QUEUED at the database level (Prisma default) when omitted.
        data: { organizationId: integration.organizationId, integrationId: integration.id, type: 'FULL', trigger: 'SCHEDULED', idempotencyKey: `scheduled:${integration.id}:${now.toISOString().slice(0, 13)}`, status: 'QUEUED' },
      });
      const payload: SyncJobPayload = { syncJobId: job.id, organizationId: integration.organizationId, integrationId: integration.id, type: 'FULL', trigger: 'SCHEDULED' };
      const bullJob = await deps.syncQueue.add(JOB_NAMES.SYNC_FULL, payload, { attempts: 5, backoff: { type: 'exponential', delay: 5_000 }, removeOnComplete: { age: 86400, count: 1000 }, removeOnFail: false });
      await deps.prisma.syncJob.update({ where: { id: job.id }, data: { bullJobId: String(bullJob.id) } });
      enqueued += 1;
    } catch (err) {
      // P2002 = an active job already exists for this integration+type (unique partial index) or same idempotency key.
      const code = (err as { code?: string }).code;
      if (code === 'P2002') skipped += 1;
      else deps.logger.error({ integrationId: integration.id, err: (err as Error).message }, 'Failed to enqueue scheduled sync');
    }
  }
  deps.logger.info({ enqueued, skipped }, 'Scheduled sync tick completed');
  return { enqueued, skipped };
}
