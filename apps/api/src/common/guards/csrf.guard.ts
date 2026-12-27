import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { APP_ENV, AppEnv } from '../config/env';
import { AuthRequest } from '../decorators/auth.decorators';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { Reflector } from '@nestjs/core';
import { AppException } from '../utils/app-exception';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defense-in-depth for cookie-authenticated state-changing requests.
 *
 * The API accepts credentials in two ways:
 *  1. `Authorization: Bearer <accessToken>` — immune to CSRF (browsers never attach it automatically).
 *  2. HttpOnly SameSite=Strict cookies — used by the web app.
 *
 * For (2) on unsafe methods we additionally require that the request carries the custom header
 * `X-Requested-With: rasana-web` (browsers cannot add custom headers cross-origin without a CORS
 * preflight, and our CORS allowlist rejects unknown origins) and that the Origin header, when
 * present, is in the allowlist.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (SAFE_METHODS.has(req.method)) return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    const authHeader = req.headers.authorization;
    const hasBearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ');
    const requestedWith = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    // 1) Reject any state-changing request that carries a disallowed Origin header.
    if (origin && !this.env.corsOrigins.includes(origin)) {
      throw AppException.forbidden('CSRF_ORIGIN_REJECTED', 'Request origin is not allowed');
    }
    // 2) Public endpoints (login/register/refresh/logout/forgot/oauth/accept-invitation) are protected by
    //    SameSite=Strict cookies + the CORS allowlist; our web client also sends X-Requested-With.
    if (isPublic) return true;
    // 3) Authenticated endpoints: Bearer tokens are immune to CSRF; cookie-only requests must prove
    //    they come from our own JavaScript by sending the custom header (not settable cross-origin
    //    without a CORS preflight). Non-browser API clients should use the Authorization header.
    if (hasBearer) return true;
    // Logout-all is authenticated by the access token in the body path only via Bearer; cookie-only callers must send the header too.
    if (requestedWith !== 'rasana-web') {
      throw AppException.forbidden('CSRF_HEADER_MISSING', 'Missing X-Requested-With header for cookie-authenticated request');
    }
    return true;
  }
}
