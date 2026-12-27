import { DynamicModule, Global, Inject, Injectable, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, Reflector } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { getStorageToken, ThrottlerGuard, ThrottlerModule, ThrottlerModuleOptions, ThrottlerStorage } from '@nestjs/throttler';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import { APP_ENV, AppEnv, loadEnv } from './common/config/env';
import { AuditModule } from './common/audit/audit.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { CsrfGuard } from './common/guards/csrf.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { OrgAccessGuard } from './common/guards/org-access.guard';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { MailModule } from './common/mail/mail.module';
import { PrismaModule } from './common/prisma/prisma.module';
import { PrismaService } from './common/prisma/prisma.service';
import { QueueModule } from './common/queue/queue.module';
import { RedisModule } from './common/redis/redis.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { AuthModule } from './modules/auth/auth.module';
import { BasalamModule } from './modules/basalam/basalam.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { CustomersModule } from './modules/customers/customers.module';
import { HealthModule } from './modules/health/health.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { MembersModule } from './modules/members/members.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OrdersModule } from './modules/orders/orders.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { ProductsModule } from './modules/products/products.module';
import { RolesModule } from './modules/roles/roles.module';
import { SettingsModule } from './modules/settings/settings.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { UsersModule } from './modules/users/users.module';

@Global()
@Module({
  providers: [{ provide: APP_ENV, useFactory: () => loadEnv(process.env) }],
  exports: [APP_ENV],
})
export class EnvModule {}

/** Throttler guard that can be switched off for the test harness (THROTTLE_DISABLED=true). */
export const THROTTLER_OPTIONS = 'THROTTLER:MODULE_OPTIONS';
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  constructor(
    @Inject(THROTTLER_OPTIONS) options: ThrottlerModuleOptions,
    @Inject(getStorageToken()) storageService: ThrottlerStorage,
    reflector: Reflector,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {
    super(options, storageService, reflector);
  }
  protected override async shouldSkip(): Promise<boolean> {
    return this.env.throttleDisabled;
  }
}

/**
 * Request context middleware: assigns a request id (echoed in error bodies and the
 * X-Request-Id response header) and binds a per-request child logger-free correlation id.
 */
export function requestIdMiddleware(req: { headers: Record<string, unknown>; requestId?: string }, res: Response, next: NextFunction) {
  const incoming = req.headers['x-request-id'];
  const id = typeof incoming === 'string' && /^[A-Za-z0-9._-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  req.requestId = id;
  res.setHeader('X-Request-Id', id);
  next();
}

@Module({
  imports: [
    EnvModule,
    PrismaModule,
    RedisModule,
    AuditModule,
    MailModule,
    QueueModule,
    JwtModule.registerAsync({ global: true, inject: [APP_ENV], useFactory: (env: AppEnv) => ({ secret: env.jwtAccessSecret, signOptions: { expiresIn: env.accessTokenTtlSeconds } }) }),
    ThrottlerModule.forRootAsync({
      inject: [APP_ENV],
      useFactory: (env: AppEnv) => ({
        throttlers: [
          { name: 'default', ttl: env.throttleTtlSeconds * 1000, limit: env.throttleLimit },
          { name: 'auth', ttl: 60_000, limit: env.authThrottleLimit },
        ],
        errorMessage: 'Too many requests. Please slow down and try again later.',
      }),
    }),
    AuthModule,
    UsersModule,
    OrganizationsModule,
    MembersModule,
    RolesModule,
    ProductsModule,
    CategoriesModule,
    InventoryModule,
    OrdersModule,
    CustomersModule,
    PaymentsModule,
    AnalyticsModule,
    NotificationsModule,
    IntegrationsModule,
    BasalamModule,
    JobsModule,
    SettingsModule,
    HealthModule,
    UploadsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    // Order matters: throttle → authenticate → CSRF → tenant/RBAC.
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: OrgAccessGuard },
  ],
})
export class AppModule {}

export type { DynamicModule, Reflector, PrismaService };
