export interface AppEnv {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  databaseUrl: string;
  redisUrl: string;
  jwtAccessSecret: string;
  accessTokenTtlSeconds: number;
  refreshTokenTtlDays: number;
  encryptionKeyRaw: string;
  corsOrigins: string[];
  appUrl: string;
  apiPublicUrl: string;
  cookieDomain?: string;
  cookieSecure: boolean;
  trustProxy: boolean;
  uploadDir: string;
  mailOutboxDir: string;
  smtpUrl?: string;
  mailFrom: string;
  exposeDevTokens: boolean;
  swaggerEnabled: boolean;
  logLevel: string;
  throttleTtlSeconds: number;
  throttleLimit: number;
  authThrottleLimit: number;
  throttleDisabled: boolean;
  basalam: {
    clientId?: string;
    clientSecret?: string;
    redirectUri: string;
    apiBaseUrl: string;
    authBaseUrl: string;
    ssoBaseUrl: string;
  };
}

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

export function loadEnv(env: NodeJS.ProcessEnv = process.env): AppEnv {
  const nodeEnv = (env.NODE_ENV ?? 'development') as AppEnv['nodeEnv'];
  const isProduction = nodeEnv === 'production';
  const required = (key: string): string => {
    const value = env[key];
    if (!value || value.trim() === '') throw new Error(`Missing required environment variable: ${key}`);
    return value;
  };
  const jwtAccessSecret = required('JWT_ACCESS_SECRET');
  if (jwtAccessSecret.length < 32) throw new Error('JWT_ACCESS_SECRET must be at least 32 characters');
  if (isProduction && /change[-_]?me|dev[-_]?secret|example/i.test(jwtAccessSecret)) {
    throw new Error('JWT_ACCESS_SECRET looks like a placeholder; set a strong random secret in production');
  }
  const apiPublicUrl = (env.API_PUBLIC_URL ?? `http://localhost:${env.PORT ?? 4000}`).replace(/\/$/, '');
  const appUrl = (env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  return {
    nodeEnv,
    isProduction,
    port: Number(env.PORT ?? 4000),
    databaseUrl: required('DATABASE_URL'),
    redisUrl: env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    jwtAccessSecret,
    accessTokenTtlSeconds: Math.max(60, Number(env.ACCESS_TOKEN_TTL_SECONDS ?? 900)),
    refreshTokenTtlDays: Math.max(1, Number(env.REFRESH_TOKEN_TTL_DAYS ?? 30)),
    encryptionKeyRaw: required('CREDENTIAL_ENCRYPTION_KEY'),
    corsOrigins: (env.CORS_ORIGINS ?? appUrl).split(',').map((s) => s.trim()).filter(Boolean),
    appUrl,
    apiPublicUrl,
    cookieDomain: env.COOKIE_DOMAIN || undefined,
    cookieSecure: bool(env.COOKIE_SECURE, isProduction),
    trustProxy: bool(env.TRUST_PROXY, false),
    uploadDir: env.UPLOAD_DIR ?? './var/uploads',
    mailOutboxDir: env.MAIL_OUTBOX_DIR ?? './var/mail-outbox',
    smtpUrl: env.SMTP_URL || undefined,
    mailFrom: env.MAIL_FROM ?? 'Rasana <no-reply@rasana.local>',
    exposeDevTokens: bool(env.MAIL_DEV_EXPOSE_TOKENS, !isProduction && nodeEnv !== 'test' ? bool(env.MAIL_DEV_EXPOSE_TOKENS, false) : false),
    swaggerEnabled: bool(env.SWAGGER_ENABLED, !isProduction),
    logLevel: env.LOG_LEVEL ?? (nodeEnv === 'test' ? 'silent' : 'info'),
    throttleTtlSeconds: Number(env.THROTTLE_TTL_SECONDS ?? 60),
    throttleLimit: Number(env.THROTTLE_LIMIT ?? 300),
    authThrottleLimit: Number(env.AUTH_THROTTLE_LIMIT ?? 10),
    throttleDisabled: bool(env.THROTTLE_DISABLED, false),
    basalam: {
      clientId: env.BASALAM_CLIENT_ID || undefined,
      clientSecret: env.BASALAM_CLIENT_SECRET || undefined,
      redirectUri: env.BASALAM_REDIRECT_URI ?? `${apiPublicUrl}/api/v1/integrations/basalam/callback`,
      apiBaseUrl: env.BASALAM_API_BASE_URL ?? 'https://openapi.basalam.com',
      authBaseUrl: env.BASALAM_AUTH_BASE_URL ?? 'https://auth.basalam.com',
      ssoBaseUrl: env.BASALAM_SSO_BASE_URL ?? 'https://basalam.com',
    },
  };
}

export const APP_ENV = Symbol('APP_ENV');
