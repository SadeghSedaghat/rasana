import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Inject } from '@nestjs/common';
import { APP_ENV, AppEnv } from '../../common/config/env';
import { AuthRequest, CurrentUser } from '../../common/decorators/auth.decorators';
import { Public } from '../../common/decorators/public.decorator';
import { clientIp, userAgent } from '../../common/utils/request';
import { AuthService, AuthTokens, SessionMeta } from './auth.service';
import { ChangePasswordDto, ForgotPasswordDto, LoginDto, LogoutDto, RefreshDto, RegisterDto, ResendVerificationDto, ResetPasswordDto, VerifyEmailDto } from './dto/auth.dto';

export const REFRESH_COOKIE = 'rasana_refresh';
export const ACCESS_COOKIE = 'rasana_access';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, @Inject(APP_ENV) private readonly env: AppEnv) {}

  private meta(req: AuthRequest): SessionMeta {
    return { ip: clientIp(req), userAgent: userAgent(req) };
  }

  /**
   * Refresh token lives in an HttpOnly, SameSite=Strict, path-scoped cookie.
   * SameSite=Strict plus the requirement of a custom header on state-changing API calls
   * (see CsrfGuard) protects against CSRF without exposing tokens to JavaScript.
   */
  private setAuthCookies(res: Response, tokens: AuthTokens): void {
    const secure = this.env.cookieSecure;
    const domain = this.env.cookieDomain;
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
      httpOnly: true,
      secure,
      sameSite: 'strict',
      path: '/api/v1/auth',
      maxAge: this.env.refreshTokenTtlDays * 24 * 3600 * 1000,
      ...(domain ? { domain } : {}),
    });
    res.cookie(ACCESS_COOKIE, tokens.accessToken, {
      httpOnly: true,
      secure,
      sameSite: 'strict',
      path: '/',
      maxAge: tokens.accessTokenExpiresIn * 1000,
      ...(domain ? { domain } : {}),
    });
  }

  private clearAuthCookies(res: Response): void {
    const domain = this.env.cookieDomain;
    res.clearCookie(REFRESH_COOKIE, { path: '/api/v1/auth', ...(domain ? { domain } : {}) });
    res.clearCookie(ACCESS_COOKIE, { path: '/', ...(domain ? { domain } : {}) });
  }

  @Public()
  @Throttle({ auth: { limit: 5, ttl: 60_000 } })
  @Post('register')
  @ApiOperation({ summary: 'Register a new account' })
  async register(@Body() dto: RegisterDto, @Req() req: AuthRequest) {
    return this.auth.register(dto, this.meta(req));
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  @ApiOperation({ summary: 'Sign in with email and password' })
  async login(@Body() dto: LoginDto, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    const { user, tokens } = await this.auth.login(dto, this.meta(req));
    this.setAuthCookies(res, tokens);
    // The refresh token is never placed in the JSON body for browser clients.
    return { user, accessToken: tokens.accessToken, expiresIn: tokens.accessTokenExpiresIn };
  }

  @Public()
  @Throttle({ auth: { limit: 30, ttl: 60_000 } })
  @HttpCode(200)
  @Post('refresh')
  @ApiOperation({ summary: 'Rotate the refresh token and obtain a new access token' })
  async refresh(@Body() dto: RefreshDto, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    const cookieToken = (req as unknown as { cookies?: Record<string, string> }).cookies?.[REFRESH_COOKIE];
    const raw = cookieToken || dto.refreshToken;
    try {
      const { user, tokens } = await this.auth.refresh(raw, this.meta(req));
      this.setAuthCookies(res, tokens);
      return { user, accessToken: tokens.accessToken, expiresIn: tokens.accessTokenExpiresIn };
    } catch (err) {
      this.clearAuthCookies(res);
      throw err;
    }
  }

  @Public()
  @HttpCode(200)
  @Post('logout')
  @ApiOperation({ summary: 'Sign out of the current session' })
  async logout(@Body() dto: LogoutDto, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    const cookieToken = (req as unknown as { cookies?: Record<string, string> }).cookies?.[REFRESH_COOKIE];
    const result = await this.auth.logout(cookieToken || dto.refreshToken, this.meta(req));
    this.clearAuthCookies(res);
    return result;
  }

  @ApiBearerAuth()
  @HttpCode(200)
  @Post('logout-all')
  @ApiOperation({ summary: 'Revoke every session (all devices)' })
  async logoutAll(@CurrentUser() user: { id: string }, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.logoutAll(user.id, this.meta(req));
    this.clearAuthCookies(res);
    return result;
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('verify-email')
  @ApiOperation({ summary: 'Verify an email address with a token' })
  async verifyEmail(@Body() dto: VerifyEmailDto, @Req() req: AuthRequest) {
    return this.auth.verifyEmail(dto.token, this.meta(req));
  }

  @Public()
  @Throttle({ auth: { limit: 3, ttl: 60_000 } })
  @HttpCode(200)
  @Post('resend-verification')
  @ApiOperation({ summary: 'Resend the verification email' })
  async resend(@Body() dto: ResendVerificationDto, @Req() req: AuthRequest) {
    return this.auth.resendVerification(dto.email, this.meta(req));
  }

  @Public()
  @Throttle({ auth: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Post('forgot-password')
  @ApiOperation({ summary: 'Request a password reset email' })
  async forgot(@Body() dto: ForgotPasswordDto, @Req() req: AuthRequest) {
    return this.auth.forgotPassword(dto.email, this.meta(req));
  }

  @Public()
  @Throttle({ auth: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('reset-password')
  @ApiOperation({ summary: 'Reset the password with a single-use token' })
  async reset(@Body() dto: ResetPasswordDto, @Req() req: AuthRequest) {
    return this.auth.resetPassword(dto, this.meta(req));
  }

  @ApiBearerAuth()
  @HttpCode(200)
  @Post('change-password')
  @ApiOperation({ summary: 'Change the password of the signed-in user' })
  async changePassword(@Body() dto: ChangePasswordDto, @CurrentUser() user: { id: string }, @Req() req: AuthRequest, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.changePassword(user.id, dto.currentPassword, dto.newPassword, this.meta(req));
    this.clearAuthCookies(res);
    return result;
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'Current user profile with organization memberships' })
  async me(@CurrentUser() user: { id: string }) {
    return this.auth.getMe(user.id);
  }

  @ApiBearerAuth()
  @Get('sessions')
  @ApiOperation({ summary: 'List active sessions' })
  async sessions(@CurrentUser() user: { id: string; sessionId: string }) {
    return this.auth.listSessions(user.id, user.sessionId);
  }

  @ApiBearerAuth()
  @Delete('sessions/:id')
  @ApiOperation({ summary: 'Revoke one session' })
  async revokeSession(@CurrentUser() user: { id: string }, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.auth.revokeSession(user.id, id, this.meta(req));
  }
}
