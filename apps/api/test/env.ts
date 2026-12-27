import { randomBytes } from 'node:crypto';
import { parseEncryptionKey } from '@rasana/shared';

/** Deterministic-enough test environment pointing at the dedicated rasana_test database. */
export function testEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    PORT: '0',
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:rasana_dev_pg_password@127.0.0.1:5433/rasana_test?schema=public',
    REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/1',
    JWT_ACCESS_SECRET: randomBytes(48).toString('hex'),
    ACCESS_TOKEN_TTL_SECONDS: '900',
    REFRESH_TOKEN_TTL_DAYS: '30',
    CREDENTIAL_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    APP_URL: 'http://localhost:3000',
    API_PUBLIC_URL: 'http://localhost:4000',
    CORS_ORIGINS: 'http://localhost:3000',
    COOKIE_SECURE: 'false',
    UPLOAD_DIR: './var/test-uploads',
    MAIL_OUTBOX_DIR: './var/test-mail',
    SWAGGER_ENABLED: 'false',
    LOG_LEVEL: 'silent',
    THROTTLE_TTL_SECONDS: '60',
    THROTTLE_LIMIT: '100000',
    AUTH_THROTTLE_LIMIT: '100000',
    MAIL_DEV_EXPOSE_TOKENS: 'true',
    THROTTLE_DISABLED: 'true',
    ...overrides,
  };
}

export function keyFor(env: NodeJS.ProcessEnv): Buffer {
  return parseEncryptionKey(env.CREDENTIAL_ENCRYPTION_KEY);
}
