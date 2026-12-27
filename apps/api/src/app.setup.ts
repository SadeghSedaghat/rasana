import { INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import { AppException } from './common/utils/app-exception';
import { requestIdMiddleware } from './app.module';
import { APP_ENV, AppEnv } from './common/config/env';

/**
 * Applies the production HTTP hardening and API conventions to an application instance.
 * Shared by main.ts (runtime) and the e2e test bootstrap so tests exercise the real pipeline.
 */
export function configureApp(app: INestApplication, env: AppEnv): void {
  const express = app.getHttpAdapter().getInstance();
  if (env.trustProxy) express.set('trust proxy', 1);
  express.disable('x-powered-by');

  // Security headers. CSP is set by the web app / Nginx for HTML; the API returns JSON only.
  app.use(
    helmet({
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] } },
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'no-referrer' },
      hsts: env.isProduction ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
      xFrameOptions: { action: 'deny' },
      noSniff: true,
    }),
  );
  app.use(requestIdMiddleware);
  // Request size limits (JSON body and form posts; file uploads use multipart with their own limits).
  app.use(json({ limit: '256kb' }));
  app.use(urlencoded({ extended: false, limit: '64kb' }));
  app.use(cookieParser());

  // CORS allowlist with credentials (cookies). Unknown origins are not reflected.
  app.enableCors({
    origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
      if (!origin || env.corsOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Organization-Id', 'X-Requested-With', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    maxAge: 600,
  });

  app.setGlobalPrefix('api/v1');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true, // strip unknown properties (mass-assignment protection)
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: false },
      stopAtFirstError: false,
      exceptionFactory: (errors) => {
        const details = flattenErrors(errors);
        return AppException.unprocessable('VALIDATION_ERROR', 'Validation failed', details);
      },
    }),
  );

  // Reject JSON bodies that are not plain objects (arrays/primitives). Prototype-pollution keys are
  // stripped by ValidationPipe whitelist + class-transformer and by never merging raw bodies into objects.
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (req.body !== undefined && req.body !== null && (typeof req.body !== 'object' || Array.isArray(req.body))) {
      return next(AppException.badRequest('INVALID_BODY', 'Request body must be a JSON object'));
    }
    return next();
  });

  if (env.swaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('Rasana API')
      .setDescription('Rasana — e-commerce management & integration platform. All tenant-scoped endpoints require the X-Organization-Id header; permissions are enforced server-side.')
      .setVersion('1.0')
      .addBearerAuth()
      .addApiKey({ type: 'apiKey', name: 'X-Organization-Id', in: 'header' }, 'org')
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api/docs', app, document, { swaggerOptions: { persistAuthorization: true } });
    express.get('/api/v1/openapi.json', (_req: Request, res: Response) => res.json(document));
  }
}

function flattenErrors(errors: { property: string; constraints?: Record<string, string>; children?: unknown[]; context?: unknown }[], parent = ''): { field: string; messages: string[] }[] {
  const out: { field: string; messages: string[] }[] = [];
  for (const err of errors) {
    const field = parent ? `${parent}.${err.property}` : err.property;
    if (err.constraints) out.push({ field, messages: Object.values(err.constraints) });
    if (Array.isArray(err.children) && err.children.length) {
      out.push(...flattenErrors(err.children as { property: string; constraints?: Record<string, string>; children?: unknown[] }[], field));
    }
  }
  return out.slice(0, 50);
}

export function appEnv(app: INestApplication): AppEnv {
  return app.get<AppEnv>(APP_ENV);
}
