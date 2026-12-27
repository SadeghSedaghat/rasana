/** BullMQ queue + job names shared by the API (producer) and worker (consumer). */

export const QUEUE_NAMES = {
  SYNC: 'rasana-sync',
  NOTIFICATIONS: 'rasana-notifications',
  ANALYTICS: 'rasana-analytics',
} as const;

export const JOB_NAMES = {
  SYNC_PRODUCTS: 'sync-products',
  SYNC_ORDERS: 'sync-orders',
  SYNC_FULL: 'sync-full',
  SCHEDULED_SYNC_TICK: 'scheduled-sync-tick',
  DELIVER_NOTIFICATION: 'deliver-notification',
  ANALYTICS_AGGREGATE: 'analytics-aggregate',
} as const;

export interface SyncJobPayload {
  syncJobId: string;
  organizationId: string;
  integrationId: string;
  type: 'PRODUCTS' | 'ORDERS' | 'FULL';
  trigger: 'MANUAL' | 'SCHEDULED' | 'WEBHOOK' | 'SYSTEM';
}

export interface DeliverNotificationPayload {
  notificationId: string;
  organizationId: string;
  /** When true the worker fans the notification out to every active member (email digest hook). */
  broadcast?: boolean;
}

export interface AnalyticsAggregatePayload {
  organizationId?: string;
  date?: string;
}

/** Default job options: exponential backoff retries; failed jobs stay in the queue (dead-letter) for inspection/retry. */
export const DEFAULT_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: false,
} as const;
