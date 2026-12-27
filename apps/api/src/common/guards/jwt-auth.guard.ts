import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AuthRequest } from '../decorators/auth.decorators';
import { AppException } from '../utils/app-exception';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Verifies the short-lived access token (Bearer header or `access_token` cookie)
 * and loads the user. Rejects deactivated users and tokens issued before the last password change.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest<AuthRequest>();
    const token = extractAccessToken(req);
    if (!token) throw AppException.unauthorized('UNAUTHENTICATED', 'Authentication is required');

    let payload: { sub?: string; sid?: string; typ?: string; iat?: number };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw AppException.unauthorized('INVALID_TOKEN', 'Access token is invalid or expired');
    }
    if (!payload.sub || payload.typ !== 'access') throw AppException.unauthorized('INVALID_TOKEN', 'Access token is invalid');

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, name: true, locale: true, isActive: true, emailVerifiedAt: true, passwordChangedAt: true },
    });
    if (!user || !user.isActive) throw AppException.unauthorized('ACCOUNT_DISABLED', 'Account is not available');
    // JWT  has one-second granularity: a token issued in the same second as the revocation is still accepted; tokens issued earlier are rejected.
    if (user.passwordChangedAt && payload.iat && payload.iat * 1000 + 1000 <= user.passwordChangedAt.getTime()) {
      throw AppException.unauthorized('TOKEN_REVOKED', 'Session is no longer valid. Please sign in again.');
    }

    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      locale: user.locale,
      emailVerified: !!user.emailVerifiedAt,
      sessionId: payload.sid ?? '',
    };
    return true;
  }
}

export function extractAccessToken(req: AuthRequest): string | null {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7).trim() || null;
  const cookie = (req as unknown as { cookies?: Record<string, string> }).cookies?.rasana_access;
  return cookie || null;
}
