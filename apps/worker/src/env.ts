import { parseEncryptionKey } from '@rasana/shared';

export interface WorkerEnv {
  databaseUrl: string;
  redisUrl: string;
  encryptionKey: Buffer;
  basalamClientId?: string;
  basalamClientSecret?: string;
  basalamApiBaseUrl: string;
  basalamAuthBaseUrl: string;
  basalamSsoBaseUrl: string;
  logLevel: string;
  scheduledSyncEnabled: boolean;
  scheduledSyncCron: string;
  concurrency: number;
  smtpUrl?: string;
  mailFrom: string;
  appUrl: string;
}

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined) return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export function loadWorkerEnv(env: NodeJS.ProcessEnv = process.env): WorkerEnv {
  const required = (key: string): string => {
    const v = env[key];
    if (!v) throw new Error(`Missing required environment variable ${key}`);
    return v;
  };
  return {
    databaseUrl: required('DATABASE_URL'),
    redisUrl: env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    encryptionKey: parseEncryptionKey(required('CREDENTIAL_ENCRYPTION_KEY')),
    basalamClientId: env.BASALAM_CLIENT_ID,
    basalamClientSecret: env.BASALAM_CLIENT_SECRET,
    basalamApiBaseUrl: env.BASALAM_API_BASE_URL ?? 'https://openapi.basalam.com',
    basalamAuthBaseUrl: env.BASALAM_AUTH_BASE_URL ?? 'https://auth.basalam.com',
    basalamSsoBaseUrl: env.BASALAM_SSO_BASE_URL ?? 'https://basalam.com',
    logLevel: env.LOG_LEVEL ?? 'info',
    scheduledSyncEnabled: bool(env.SCHEDULED_SYNC_ENABLED, true),
    scheduledSyncCron: env.SCHEDULED_SYNC_CRON ?? '*/15 * * * *',
    concurrency: Math.max(1, Number(env.WORKER_CONCURRENCY ?? 4) || 4),
    smtpUrl: env.SMTP_URL,
    mailFrom: env.MAIL_FROM ?? 'Rasana <no-reply@rasana.local>',
    appUrl: env.APP_URL ?? 'http://localhost:3000',
  };
}
