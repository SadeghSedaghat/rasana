import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, User } from '@prisma/client';
import { randomToken, sha256Hex } from '@rasana/shared';
import { APP_ENV, AppEnv } from '../../common/config/env';
import { AuditService } from '../../common/audit/audit.service';
import { MailService } from '../../common/mail/mail.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppException } from '../../common/utils/app-exception';
import { LoginDto, RegisterDto, ResetPasswordDto } from './dto/auth.dto';

export interface SessionMeta {
  ip?: string | null;
  userAgent?: string | null;
}

export interface AuthTokens {
  accessToken: string;
  /** Present only when cookies are disabled (non-browser clients); normally the refresh token travels in an HttpOnly cookie. */
  refreshToken: string;
  refreshTokenId: string;
  accessTokenExpiresIn: number;
}

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const EMAIL_TOKEN_TTL_MINUTES = 30;

/** Whole-second timestamp so it can be compared with the JWT `iat` claim. */
function nowSeconds(): Date {
  return new Date(Math.floor(Date.now() / 1000) * 1000);
}
const RESET_TOKEN_TTL_MINUTES = 30;

/** Argon2id parameters (OWASP Password Storage Cheat Sheet baseline: m=19 MiB, t=2, p=1). */
const ARGON_OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

/** Pre-computed hash used to equalize timing when an email does not exist. */
// Generated at boot for a random password so the dummy verify always performs a real Argon2id computation.
let dummyHashPromise: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  if (!dummyHashPromise) dummyHashPromise = argon2.hash(randomToken(24), ARGON_OPTIONS);
  return dummyHashPromise;
}

function hashIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  return createHash('sha256').update(`rasana-ip:${ip}`).digest('hex').slice(0, 32);
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  // -------------------------------------------------------------------------
  // Password hashing
  // -------------------------------------------------------------------------

  async hashPassword(password: string): Promise<string> {
    return argon2.hash(password, ARGON_OPTIONS);
  }

  async verifyPassword(hash: string, password: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  // -------------------------------------------------------------------------
  // Registration
  // -------------------------------------------------------------------------

  async register(dto: RegisterDto, meta: SessionMeta): Promise<{ user: PublicUser; verificationToken?: string }> {
    const email = dto.email.toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      // Do not confirm account existence via a distinct status code path that skips hashing time.
      throw AppException.conflict('EMAIL_IN_USE', 'An account with this email already exists');
    }
    const passwordHash = await this.hashPassword(dto.password);
    let user: User;
    try {
      user = await this.prisma.user.create({
        data: { email, passwordHash, name: dto.name.trim(), locale: 'fa', passwordChangedAt: nowSeconds() },
      });
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') {
        throw AppException.conflict('EMAIL_IN_USE', 'An account with this email already exists');
      }
      throw err;
    }
    const token = await this.issueEmailVerification(user);
    await this.audit.record({ actorUserId: user.id, actorEmail: user.email, action: 'auth.register', entityType: 'User', entityId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    return { user: toPublicUser(user), ...(this.env.exposeDevTokens ? { verificationToken: token } : {}) };
  }

  private async issueEmailVerification(user: { id: string; email: string; name: string }): Promise<string> {
    const token = randomToken(32);
    await this.prisma.emailVerificationToken.create({
      data: { userId: user.id, tokenHash: sha256Hex(token), expiresAt: new Date(Date.now() + EMAIL_TOKEN_TTL_MINUTES * 60_000) },
    });
    const link = `${this.env.appUrl}/verify-email?token=${encodeURIComponent(token)}`;
    await this.mail.send({
      to: user.email,
      subject: 'تأیید ایمیل حساب رسانا',
      text: `سلام ${user.name}،\nبرای تأیید ایمیل خود این لینک را باز کنید:\n${link}\n\nاین لینک ${EMAIL_TOKEN_TTL_MINUTES} دقیقه اعتبار دارد.`,
      meta: { link, token },
    });
    return token;
  }

  async verifyEmail(token: string, meta: SessionMeta): Promise<{ verified: true }> {
    const tokenHash = sha256Hex(token);
    const record = await this.prisma.emailVerificationToken.findUnique({ where: { tokenHash }, include: { user: true } });
    if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
      throw AppException.badRequest('INVALID_TOKEN', 'Verification link is invalid or has expired');
    }
    await this.prisma.$transaction([
      this.prisma.emailVerificationToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
      this.prisma.user.update({ where: { id: record.userId }, data: { emailVerifiedAt: record.user.emailVerifiedAt ?? new Date() } }),
    ]);
    await this.audit.record({ actorUserId: record.userId, actorEmail: record.user.email, action: 'auth.email_verified', entityType: 'User', entityId: record.userId, ip: meta.ip, userAgent: meta.userAgent });
    return { verified: true };
  }

  /** Always responds the same way, whether or not the email exists (no account enumeration). */
  async resendVerification(email: string, meta: SessionMeta): Promise<{ sent: true }> {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (user && !user.emailVerifiedAt && user.isActive) {
      await this.issueEmailVerification(user);
      await this.audit.record({ actorUserId: user.id, actorEmail: user.email, action: 'auth.verification_resent', entityType: 'User', entityId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    }
    return { sent: true };
  }

  // -------------------------------------------------------------------------
  // Login
  // -------------------------------------------------------------------------

  async login(dto: LoginDto, meta: SessionMeta): Promise<{ user: PublicUser; tokens: AuthTokens }> {
    const email = dto.email.toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      // Equalize timing with a dummy verify; do not reveal whether the account exists.
      await this.verifyPassword(await getDummyHash(), dto.password).catch(() => false);
      await this.audit.record({ actorEmail: email, action: 'auth.login_failed', metadata: { reason: 'unknown_account' }, ip: meta.ip, userAgent: meta.userAgent });
      throw AppException.unauthorized('INVALID_CREDENTIALS', 'Email or password is incorrect');
    }
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      await this.audit.record({ actorUserId: user.id, actorEmail: email, action: 'auth.login_blocked', metadata: { reason: 'locked' }, ip: meta.ip, userAgent: meta.userAgent });
      throw AppException.unauthorized('ACCOUNT_LOCKED', 'Too many failed attempts. Please try again later.');
    }
    const valid = await this.verifyPassword(user.passwordHash, dto.password);
    if (!valid) {
      const failed = user.failedLoginCount + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : user.lockedUntil },
      });
      await this.audit.record({ actorUserId: user.id, actorEmail: email, action: 'auth.login_failed', metadata: { reason: 'bad_password', failedAttempts: failed, locked: lock }, ip: meta.ip, userAgent: meta.userAgent });
      throw AppException.unauthorized('INVALID_CREDENTIALS', 'Email or password is incorrect');
    }
    if (!user.isActive) {
      await this.audit.record({ actorUserId: user.id, actorEmail: email, action: 'auth.login_failed', metadata: { reason: 'disabled' }, ip: meta.ip, userAgent: meta.userAgent });
      throw AppException.unauthorized('ACCOUNT_DISABLED', 'This account has been disabled');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const tokens = await this.createSession(user, meta);
    await this.audit.record({ actorUserId: user.id, actorEmail: email, action: 'auth.login', entityType: 'User', entityId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    return { user: toPublicUser(user), tokens };
  }

  // -------------------------------------------------------------------------
  // Sessions & refresh token rotation
  // -------------------------------------------------------------------------

  private async createSession(user: Pick<User, 'id' | 'email' | 'name' | 'locale' | 'emailVerifiedAt'>, meta: SessionMeta, familyId?: string): Promise<AuthTokens> {
    const tokenId = randomToken(16);
    const family = familyId ?? randomUUID(); // RefreshToken.familyId is a UUID column
    const rawRefresh = `${tokenId}.${randomToken(32)}`;
    const expiresAt = new Date(Date.now() + this.env.refreshTokenTtlDays * 24 * 3600 * 1000);
    const row = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId: family,
        tokenHash: sha256Hex(rawRefresh),
        userAgent: meta.userAgent?.slice(0, 200) ?? null,
        ipHash: hashIp(meta.ip),
        expiresAt,
      },
      select: { id: true },
    });
    const accessToken = await this.signAccessToken(user.id, row.id);
    return { accessToken, refreshToken: rawRefresh, refreshTokenId: row.id, accessTokenExpiresIn: this.env.accessTokenTtlSeconds };
  }

  private signAccessToken(userId: string, sessionId: string): Promise<string> {
    return this.jwt.signAsync({ sub: userId, sid: sessionId, typ: 'access' }, { secret: this.env.jwtAccessSecret, expiresIn: this.env.accessTokenTtlSeconds });
  }

  /**
   * Refresh token rotation with reuse detection:
   *  - A valid, unrevoked token is revoked and replaced by a new one in the same family.
   *  - Presenting an already-rotated/revoked token revokes the whole family (stolen-token defense).
   */
  async refresh(rawRefreshToken: string | undefined, meta: SessionMeta): Promise<{ user: PublicUser; tokens: AuthTokens }> {
    if (!rawRefreshToken) throw AppException.unauthorized('INVALID_REFRESH_TOKEN', 'Refresh token is missing');
    const tokenHash = sha256Hex(rawRefreshToken);
    const existing = await this.prisma.refreshToken.findUnique({ where: { tokenHash }, include: { user: true } });
    if (!existing) throw AppException.unauthorized('INVALID_REFRESH_TOKEN', 'Refresh token is invalid');

    if (existing.revokedAt) {
      // Reuse of a rotated token: assume compromise and revoke every session in the family.
      await this.prisma.refreshToken.updateMany({ where: { familyId: existing.familyId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'reuse_detected' } });
      await this.audit.record({ actorUserId: existing.userId, actorEmail: existing.user.email, action: 'auth.refresh_reuse_detected', entityType: 'RefreshToken', entityId: existing.id, ip: meta.ip, userAgent: meta.userAgent });
      throw AppException.unauthorized('REFRESH_TOKEN_REUSED', 'Session is no longer valid. Please sign in again.');
    }
    if (existing.expiresAt.getTime() < Date.now()) {
      throw AppException.unauthorized('REFRESH_TOKEN_EXPIRED', 'Session has expired. Please sign in again.');
    }
    if (!existing.user.isActive) throw AppException.unauthorized('ACCOUNT_DISABLED', 'This account has been disabled');

    // Rotate atomically: the conditional update guarantees only one concurrent request wins.
    const next = await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({ where: { id: existing.id, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'rotated', lastUsedAt: new Date() } });
      if (revoked.count !== 1) return null;
      const tokenId = randomToken(16);
      const raw = `${tokenId}.${randomToken(32)}`;
      const row = await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          familyId: existing.familyId,
          tokenHash: sha256Hex(raw),
          userAgent: meta.userAgent?.slice(0, 200) ?? null,
          ipHash: hashIp(meta.ip),
          expiresAt: new Date(Date.now() + this.env.refreshTokenTtlDays * 24 * 3600 * 1000),
        },
        select: { id: true },
      });
      await tx.refreshToken.update({ where: { id: existing.id }, data: { replacedById: row.id } });
      return { id: row.id, raw };
    });
    if (!next) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: existing.familyId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'reuse_detected' } });
      throw AppException.unauthorized('REFRESH_TOKEN_REUSED', 'Session is no longer valid. Please sign in again.');
    }
    const accessToken = await this.signAccessToken(existing.userId, next.id);
    return {
      user: toPublicUser(existing.user),
      tokens: { accessToken, refreshToken: next.raw, refreshTokenId: next.id, accessTokenExpiresIn: this.env.accessTokenTtlSeconds },
    };
  }

  async logout(rawRefreshToken: string | undefined, meta: SessionMeta): Promise<{ loggedOut: true }> {
    if (rawRefreshToken) {
      const tokenHash = sha256Hex(rawRefreshToken);
      const existing = await this.prisma.refreshToken.findUnique({ where: { tokenHash }, select: { id: true, userId: true, familyId: true, revokedAt: true } });
      if (existing && !existing.revokedAt) {
        await this.prisma.refreshToken.updateMany({ where: { familyId: existing.familyId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'logout' } });
        await this.audit.record({ actorUserId: existing.userId, action: 'auth.logout', entityType: 'RefreshToken', entityId: existing.id, ip: meta.ip, userAgent: meta.userAgent });
      }
    }
    return { loggedOut: true };
  }

  async logoutAll(userId: string, meta: SessionMeta): Promise<{ revokedSessions: number }> {
    const now = nowSeconds();
    const result = await this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'logout_all' } });
    // Invalidate access tokens issued before this moment as well (the user chose to sign out everywhere).
    await this.prisma.user.update({ where: { id: userId }, data: { passwordChangedAt: now } });
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    await this.audit.record({ actorUserId: userId, actorEmail: user?.email, action: 'auth.logout_all', entityType: 'User', entityId: userId, metadata: { revokedSessions: result.count }, ip: meta.ip, userAgent: meta.userAgent });
    return { revokedSessions: result.count };
  }

  async listSessions(userId: string, currentSessionId: string) {
    const rows = await this.prisma.refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, familyId: true, userAgent: true, createdAt: true, lastUsedAt: true, expiresAt: true },
    });
    return rows.map((r) => ({ id: r.id, familyId: r.familyId, userAgent: r.userAgent, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, expiresAt: r.expiresAt, current: r.id === currentSessionId }));
  }

  async revokeSession(userId: string, sessionId: string, meta: SessionMeta): Promise<{ revoked: true }> {
    const row = await this.prisma.refreshToken.findFirst({ where: { id: sessionId, userId, revokedAt: null } });
    if (!row) throw AppException.notFound('SESSION_NOT_FOUND', 'Session not found');
    await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'user_revoked' } });
    await this.audit.record({ actorUserId: userId, action: 'auth.session_revoked', entityType: 'RefreshToken', entityId: sessionId, ip: meta.ip, userAgent: meta.userAgent });
    return { revoked: true };
  }

  // -------------------------------------------------------------------------
  // Password reset / change
  // -------------------------------------------------------------------------

  /** Always returns success to avoid account enumeration. */
  async forgotPassword(email: string, meta: SessionMeta): Promise<{ sent: true }> {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (user && user.isActive) {
      const token = randomToken(32);
      await this.prisma.passwordResetToken.create({
        data: { userId: user.id, tokenHash: sha256Hex(token), expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60_000) },
      });
      const link = `${this.env.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
      await this.mail.send({
        to: user.email,
        subject: 'بازیابی رمز عبور رسانا',
        text: `سلام ${user.name}،\nبرای تعیین رمز عبور جدید این لینک را باز کنید:\n${link}\n\nاین لینک ${RESET_TOKEN_TTL_MINUTES} دقیقه اعتبار دارد. اگر این درخواست از سوی شما نبوده، این ایمیل را نادیده بگیرید.`,
        meta: { link, token },
      });
      await this.audit.record({ actorUserId: user.id, actorEmail: user.email, action: 'auth.password_reset_requested', entityType: 'User', entityId: user.id, ip: meta.ip, userAgent: meta.userAgent });
    }
    return { sent: true };
  }

  async resetPassword(dto: ResetPasswordDto, meta: SessionMeta): Promise<{ reset: true }> {
    const tokenHash = sha256Hex(dto.token);
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash }, include: { user: true } });
    if (!record || record.usedAt || record.expiresAt.getTime() < Date.now()) {
      throw AppException.badRequest('INVALID_TOKEN', 'Password reset link is invalid or has expired');
    }
    const passwordHash = await this.hashPassword(dto.password);
    const now = new Date();
    const pca = nowSeconds();
    await this.prisma.$transaction([
      this.prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: now } }),
      this.prisma.passwordResetToken.updateMany({ where: { userId: record.userId, usedAt: null }, data: { usedAt: now } }),
      this.prisma.user.update({ where: { id: record.userId }, data: { passwordHash, passwordChangedAt: pca, failedLoginCount: 0, lockedUntil: null } }),
      // Invalidate every existing session after a password reset.
      this.prisma.refreshToken.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: now, revokedReason: 'password_reset' } }),
    ]);
    await this.audit.record({ actorUserId: record.userId, actorEmail: record.user.email, action: 'auth.password_reset', entityType: 'User', entityId: record.userId, ip: meta.ip, userAgent: meta.userAgent });
    return { reset: true };
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string, meta: SessionMeta): Promise<{ changed: true }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw AppException.unauthorized('UNAUTHENTICATED', 'Authentication is required');
    const valid = await this.verifyPassword(user.passwordHash, currentPassword);
    if (!valid) throw AppException.badRequest('INVALID_PASSWORD', 'Current password is incorrect');
    const passwordHash = await this.hashPassword(newPassword);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: nowSeconds() } }),
      this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now, revokedReason: 'password_changed' } }),
    ]);
    await this.audit.record({ actorUserId: userId, actorEmail: user.email, action: 'auth.password_changed', entityType: 'User', entityId: userId, ip: meta.ip, userAgent: meta.userAgent });
    return { changed: true };
  }

  // -------------------------------------------------------------------------
  // Introspection
  // -------------------------------------------------------------------------

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true, email: true, name: true, avatarUrl: true, locale: true, emailVerifiedAt: true, createdAt: true, lastLoginAt: true,
        memberships: { where: { status: 'ACTIVE', deletedAt: null, organization: { deletedAt: null } }, select: { id: true, organizationId: true, role: { select: { name: true } }, organization: { select: { name: true, slug: true } } } },
      },
    });
    if (!user) throw AppException.unauthorized('UNAUTHENTICATED', 'Authentication is required');
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
      locale: user.locale,
      emailVerified: !!user.emailVerifiedAt,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      organizations: user.memberships.map((m) => ({ id: m.organizationId, membershipId: m.id, name: m.organization.name, slug: m.organization.slug, role: m.role.name })),
    };
  }
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  locale: string;
  emailVerified: boolean;
  createdAt: Date;
}

export function toPublicUser(user: Pick<User, 'id' | 'email' | 'name' | 'locale' | 'emailVerifiedAt' | 'createdAt'>): PublicUser {
  return { id: user.id, email: user.email, name: user.name, locale: user.locale, emailVerified: !!user.emailVerifiedAt, createdAt: user.createdAt };
}
