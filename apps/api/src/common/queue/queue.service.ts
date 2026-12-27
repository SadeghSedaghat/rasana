import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue, JobsOptions } from 'bullmq';
import type IORedis from 'ioredis';
import { DEFAULT_JOB_OPTIONS, JOB_NAMES, QUEUE_NAMES, SyncJobPayload } from '@rasana/shared';
import { APP_ENV, AppEnv } from '../config/env';
import { RedisService } from '../redis/redis.service';

/**
 * Producer side of the BullMQ queues. The API never processes jobs itself.
 * Jobs are added with retry/backoff defaults; sync jobs carry the SyncJob id so the worker
 * can run idempotently.
 */
@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly syncQueue: Queue;
  private readonly notificationQueue: Queue;
  private readonly analyticsQueue: Queue;
  private readonly connection: IORedis;

  constructor(@Inject(APP_ENV) env: AppEnv, redis: RedisService) {
    void env;
    this.connection = redis.duplicateForQueue();
    const prefix = 'rasana';
    this.syncQueue = new Queue(QUEUE_NAMES.SYNC, { connection: this.connection, prefix });
    this.notificationQueue = new Queue(QUEUE_NAMES.NOTIFICATIONS, { connection: this.connection, prefix });
    this.analyticsQueue = new Queue(QUEUE_NAMES.ANALYTICS, { connection: this.connection, prefix });
  }

  private jobName(type: SyncJobPayload['type']): string {
    return type === 'PRODUCTS' ? JOB_NAMES.SYNC_PRODUCTS : type === 'ORDERS' ? JOB_NAMES.SYNC_ORDERS : JOB_NAMES.SYNC_FULL;
  }

  async enqueueSync(payload: SyncJobPayload): Promise<string | null> {
    try {
      const job = await this.syncQueue.add(this.jobName(payload.type), payload, { ...DEFAULT_JOB_OPTIONS, jobId: `sync-${payload.syncJobId}` });
      return String(job.id ?? '');
    } catch {
      return null;
    }
  }

  async enqueueNotification(notificationId: string, organizationId: string, broadcast = false): Promise<void> {
    try {
      await this.notificationQueue.add(JOB_NAMES.DELIVER_NOTIFICATION, { notificationId, organizationId, broadcast }, { ...DEFAULT_JOB_OPTIONS, jobId: `notif-${notificationId}` });
    } catch {
      /* in-app notification row already exists; delivery is best-effort */
    }
  }

  async enqueueAnalytics(organizationId?: string): Promise<void> {
    try {
      const opts: JobsOptions = { ...DEFAULT_JOB_OPTIONS };
      await this.analyticsQueue.add(JOB_NAMES.ANALYTICS_AGGREGATE, { organizationId }, opts);
    } catch {
      /* best effort */
    }
  }

  async queueHealth(): Promise<{ redis: boolean; waiting: number; active: number; failed: number; delayed: number }> {
    try {
      const counts = await this.syncQueue.getJobCounts('waiting', 'active', 'failed', 'delayed');
      return { redis: true, waiting: counts.waiting ?? 0, active: counts.active ?? 0, failed: counts.failed ?? 0, delayed: counts.delayed ?? 0 };
    } catch {
      return { redis: false, waiting: 0, active: 0, failed: 0, delayed: 0 };
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([this.syncQueue.close(), this.notificationQueue.close(), this.analyticsQueue.close()]);
    await this.connection.quit().catch(() => this.connection.disconnect());
  }
}
