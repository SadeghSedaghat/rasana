/**
 * Rasana background worker.
 *
 * Consumes BullMQ queues:
 *  - rasana-sync          product/order synchronization (retry + exponential backoff via BullMQ,
 *                         in-process retry/backoff for provider rate limits inside the engine)
 *  - rasana-notifications notification delivery
 *  - rasana-analytics     daily roll-up aggregation
 *
 * Also owns the repeatable "scheduled-sync-tick" job that enqueues due integration syncs.
 * Graceful shutdown closes workers and the Redis connection on SIGTERM/SIGINT.
 */
import * as dotenv from 'dotenv';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { BasalamAdapter as BasalamAdapterClass } from '@rasana/shared';
import { MapAdapterRegistry, BasalamAdapter, SyncEngine, QUEUE_NAMES, JOB_NAMES, SyncJobPayload, DEFAULT_JOB_OPTIONS, LoggerLike } from '@rasana/shared';
import { Queue, Worker, JobsOptions } from 'bullmq';
import IORedis from 'ioredis';
import pino from 'pino';
import { loadWorkerEnv } from './env';
import { NotificationProcessor } from './processors/notification.processor';
import { AnalyticsProcessor } from './processors/analytics.processor';
import { handleScheduledSyncTick } from './processors/scheduled-sync.processor';

async function main() {
  const envFile = resolve(process.cwd(), '.env');
  if (existsSync(envFile)) dotenv.config({ path: envFile });
  const env = loadWorkerEnv();
  const logger = pino({ level: env.logLevel, base: { service: 'rasana-worker' } });
  const log: LoggerLike = {
    info: (obj, msg) => logger.info(obj, msg),
    warn: (obj, msg) => logger.warn(obj, msg),
    error: (obj, msg) => logger.error(obj, msg),
  };

  const prisma = new PrismaClient({ datasources: { db: { url: env.databaseUrl } } });
  const redis = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
  const queueConnection = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });

  const registry = new MapAdapterRegistry([
    new BasalamAdapterClass({ apiBaseUrl: env.basalamApiBaseUrl, authBaseUrl: env.basalamAuthBaseUrl, ssoBaseUrl: env.basalamSsoBaseUrl }),
  ]);
  const engine = new SyncEngine({
    prisma,
    registry,
    encryptionKey: env.encryptionKey,
    clientCredentials: env.basalamClientId && env.basalamClientSecret ? { BASALAM: { clientId: env.basalamClientId, clientSecret: env.basalamClientSecret } } : undefined,
    logger: log,
  });

  const queuePrefix = 'rasana'; // must match QueueService in the API
  const syncQueue = new Queue(QUEUE_NAMES.SYNC, { connection: queueConnection, prefix: queuePrefix });
  const notificationQueue = new Queue(QUEUE_NAMES.NOTIFICATIONS, { connection: queueConnection, prefix: queuePrefix });
  const analyticsQueue = new Queue(QUEUE_NAMES.ANALYTICS, { connection: queueConnection, prefix: queuePrefix });
  const notifications = new NotificationProcessor({ prisma, logger: log, smtpUrl: env.smtpUrl, mailFrom: env.mailFrom, appUrl: env.appUrl });
  const analytics = new AnalyticsProcessor({ prisma, logger: log, redis });

  const workers: Worker[] = [];

  const syncWorker = new Worker(
    QUEUE_NAMES.SYNC,
    async (job) => {
      if (job.name === JOB_NAMES.SCHEDULED_SYNC_TICK) {
        return handleScheduledSyncTick({ prisma, syncQueue, logger: log });
      }
      const data = job.data as SyncJobPayload;
      logger.info({ jobId: job.id, syncJobId: data.syncJobId, type: data.type, attempt: job.attemptsMade + 1 }, 'Processing sync job');
      const summary = await engine.runSyncJob(data.syncJobId);
      // Throw so BullMQ retries with exponential backoff when the run failed transiently
      // (engine already attempted in-process retries for rate limits / 5xx / network errors).
      if (summary.status === 'FAILED' && !/INVALID_GRANT|UNAUTHORIZED|FORBIDDEN|INVALID_CREDENTIALS|not connected/.test(summary.errorMessage ?? '')) {
        throw new Error(summary.errorMessage ?? 'Sync failed');
      }
      return summary;
    },
    { connection: redis, concurrency: env.concurrency, prefix: queuePrefix },
  );
  workers.push(syncWorker);

  const notificationWorker = new Worker(QUEUE_NAMES.NOTIFICATIONS, async (job) => notifications.process(job), { connection: redis, concurrency: env.concurrency, prefix: queuePrefix });
  workers.push(notificationWorker);

  const analyticsWorker = new Worker(QUEUE_NAMES.ANALYTICS, async (job) => analytics.process(job), { connection: redis, concurrency: 1, prefix: queuePrefix });
  workers.push(analyticsWorker);

  for (const w of workers) {
    w.on('failed', (job, err) => {
      logger.error({ queue: w.name, jobId: job?.id, name: job?.name, attemptsMade: job?.attemptsMade, err: err.message }, 'Job failed');
    });
    w.on('error', (err) => logger.error({ queue: w.name, err: err.message }, 'Worker error'));
  }

  // Dead-letter inspection: BullMQ keeps failed jobs (removeOnFail: false). Log a periodic summary.
  const dlqTimer = setInterval(async () => {
    try {
      for (const q of [syncQueue, notificationQueue, analyticsQueue]) {
        const failed = await q.getFailedCount();
        if (failed > 0) logger.warn({ queue: q.name, failedJobs: failed }, 'Queue has failed jobs awaiting inspection');
      }
    } catch {
      /* redis unavailable — next tick will retry */
    }
  }, 60_000);
  dlqTimer.unref();

  // Repeatable jobs (idempotent upserts keyed by jobId).
  // Repeatable jobs: fixed scheduler ids make registration idempotent across restarts.
  if (env.scheduledSyncEnabled) {
    await syncQueue.upsertJobScheduler('scheduled-sync-tick', { pattern: env.scheduledSyncCron }, { name: JOB_NAMES.SCHEDULED_SYNC_TICK, data: {}, opts: { ...DEFAULT_JOB_OPTIONS, removeOnComplete: { age: 3600, count: 50 }, removeOnFail: { age: 86400, count: 100 } } });
  }
  await analyticsQueue.upsertJobScheduler('analytics-aggregate', { pattern: '0 * * * *' }, { name: JOB_NAMES.ANALYTICS_AGGREGATE, data: {}, opts: { ...DEFAULT_JOB_OPTIONS, removeOnComplete: { age: 3600, count: 50 } } });

  logger.info({ concurrency: env.concurrency, scheduledSync: env.scheduledSyncEnabled, cron: env.scheduledSyncCron, basalamApiBaseUrl: env.basalamApiBaseUrl }, 'Rasana worker started');

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Graceful shutdown started');
    clearInterval(dlqTimer);
    await Promise.allSettled(workers.map((w) => w.close()));
    await Promise.allSettled([syncQueue.close(), notificationQueue.close(), analyticsQueue.close()]);
    await Promise.allSettled([redis.quit(), queueConnection.quit(), prisma.$disconnect()]);
    logger.info('Worker stopped');
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (err) => logger.error({ err: (err as Error)?.message ?? String(err) }, 'Unhandled rejection'));
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('Worker failed to start:', err);
  process.exit(1);
});
