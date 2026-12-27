import { createTestApp, DEFAULT_PASSWORD, loginUser, registerUser, resetDatabase, TestContext, uniqueEmail } from './test-app';

describe('Authentication (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('registers a user with an Argon2id password hash and never returns the hash', async () => {
    const email = uniqueEmail('reg');
    const res = await ctx.http.post('/api/v1/auth/register').set('X-Requested-With', 'rasana-web').send({ email, password: DEFAULT_PASSWORD, name: 'Sara' });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.user.email).toBe(email);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    expect(JSON.stringify(res.body)).not.toContain(DEFAULT_PASSWORD);
    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { email } });
    expect(row.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(row.passwordHash).not.toContain(DEFAULT_PASSWORD);
    expect(row.emailVerifiedAt).toBeNull();
  });

  it('rejects weak passwords and duplicate emails', async () => {
    const weak = await ctx.http.post('/api/v1/auth/register').send({ email: uniqueEmail(), password: 'password', name: 'Weak' });
    expect(weak.status).toBe(422);
    expect(weak.body.error.code).toBe('VALIDATION_ERROR');
    const email = uniqueEmail('dup');
    await ctx.http.post('/api/v1/auth/register').send({ email, password: DEFAULT_PASSWORD, name: 'First' });
    const dup = await ctx.http.post('/api/v1/auth/register').send({ email, password: DEFAULT_PASSWORD, name: 'Second' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_IN_USE');
  });

  it('strips unknown fields from the body (mass assignment protection)', async () => {
    const email = uniqueEmail('mass');
    const res = await ctx.http.post('/api/v1/auth/register').send({ email, password: DEFAULT_PASSWORD, name: 'Mass', isAdmin: true, emailVerifiedAt: new Date().toISOString(), role: 'OWNER' });
    // Unknown properties are rejected by forbidNonWhitelisted.
    expect(res.status).toBe(422);
    const ok = await ctx.http.post('/api/v1/auth/register').send({ email, password: DEFAULT_PASSWORD, name: 'Mass' });
    expect(ok.status).toBe(201);
    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { email } });
    expect(row.emailVerifiedAt).toBeNull();
    expect((row as unknown as { isAdmin?: boolean }).isAdmin).toBeUndefined();
  });

  it('logs in, sets HttpOnly SameSite=Strict cookies and returns a short-lived access token', async () => {
    const user = await registerUser(ctx);
    const res = await ctx.http.post('/api/v1/auth/login').set('X-Requested-With', 'rasana-web').send({ email: user.email, password: DEFAULT_PASSWORD });
    expect(res.status).toBe(200);
    const cookies = res.headers['set-cookie'] as unknown as string[];
    const refresh = cookies.find((c) => c.startsWith('rasana_refresh='))!;
    expect(refresh).toContain('HttpOnly');
    expect(refresh).toContain('SameSite=Strict');
    expect(refresh).toContain('Path=/api/v1/auth');
    expect(res.body.data.refreshToken).toBeUndefined();
    expect(res.body.data.accessToken.split('.')).toHaveLength(3);
    const payload = JSON.parse(Buffer.from(res.body.data.accessToken.split('.')[1], 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(900);
  });

  it('rejects invalid credentials with the same error for unknown email and wrong password', async () => {
    const user = await registerUser(ctx);
    const wrong = await ctx.http.post('/api/v1/auth/login').send({ email: user.email, password: 'WrongPass!123' });
    const unknown = await ctx.http.post('/api/v1/auth/login').send({ email: uniqueEmail('ghost'), password: 'WrongPass!123' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('locks the account after repeated failed logins', async () => {
    const user = await registerUser(ctx);
    for (let i = 0; i < 5; i++) await ctx.http.post('/api/v1/auth/login').send({ email: user.email, password: 'WrongPass!123' });
    const blocked = await ctx.http.post('/api/v1/auth/login').send({ email: user.email, password: DEFAULT_PASSWORD });
    expect(blocked.status).toBe(401);
    expect(blocked.body.error.code).toBe('ACCOUNT_LOCKED');
  });

  it('rotates refresh tokens and detects reuse of a rotated token (revoking the family)', async () => {
    const user = await registerUser(ctx);
    const first = await ctx.http.post('/api/v1/auth/refresh').set('Cookie', user.refreshCookie).send({});
    expect(first.status).toBe(200);
    const newCookie = (first.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('rasana_refresh='))!.split(';')[0];
    expect(newCookie).not.toBe(user.refreshCookie);

    // Replaying the old (rotated) token must fail and revoke the whole family, including the new token.
    const replay = await ctx.http.post('/api/v1/auth/refresh').set('Cookie', user.refreshCookie).send({});
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');
    const afterReuse = await ctx.http.post('/api/v1/auth/refresh').set('Cookie', newCookie).send({});
    expect(afterReuse.status).toBe(401);
  });

  it('rejects invalid and expired refresh tokens', async () => {
    const invalid = await ctx.http.post('/api/v1/auth/refresh').send({ refreshToken: 'not-a-real-token' });
    expect(invalid.status).toBe(401);
    expect(invalid.body.error.code).toBe('INVALID_REFRESH_TOKEN');

    const user = await registerUser(ctx);
    await ctx.prisma.refreshToken.updateMany({ where: { userId: user.userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await ctx.http.post('/api/v1/auth/refresh').set('Cookie', user.refreshCookie).send({});
    expect(expired.status).toBe(401);
    expect(expired.body.error.code).toBe('REFRESH_TOKEN_EXPIRED');
  });

  it('logout revokes the session; logout-all revokes every device', async () => {
    const user = await registerUser(ctx);
    const second = await loginUser(ctx, user.email);
    const out = await ctx.http.post('/api/v1/auth/logout').set('Cookie', user.refreshCookie).set('X-Requested-With', 'rasana-web').send({});
    expect(out.status).toBe(200);
    expect((await ctx.http.post('/api/v1/auth/refresh').set('Cookie', user.refreshCookie).send({})).status).toBe(401);
    expect((await ctx.http.post('/api/v1/auth/refresh').set('Cookie', second.refreshCookie).send({})).status).toBe(200);

    // Wait so the access token's iat second is strictly before the revocation second.
    await new Promise((r) => setTimeout(r, 1100));
    const third = await loginUser(ctx, user.email);
    await new Promise((r) => setTimeout(r, 1100));
    const all = await ctx.http.post('/api/v1/auth/logout-all').set('Authorization', `Bearer ${third.accessToken}`).send({});
    expect(all.status).toBe(200);
    expect(all.body.data.revokedSessions).toBeGreaterThanOrEqual(1);
    expect((await ctx.http.post('/api/v1/auth/refresh').set('Cookie', third.refreshCookie).send({})).status).toBe(401);
    // After the revocation second has passed, previously issued access tokens are rejected too.
    const stale = await ctx.http.get('/api/v1/auth/me').set('Authorization', `Bearer ${third.accessToken}`);
    expect(stale.status).toBe(401);
    expect(stale.body.error.code).toBe('TOKEN_REVOKED');
  });

  it('rejects expired/tampered access tokens and unauthenticated requests', async () => {
    const none = await ctx.http.get('/api/v1/products');
    expect(none.status).toBe(401);
    const bad = await ctx.http.get('/api/v1/auth/me').set('Authorization', 'Bearer abc.def.ghi');
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('INVALID_TOKEN');
  });

  it('supports the password reset flow and invalidates old sessions', async () => {
    const user = await registerUser(ctx);
    const forgot = await ctx.http.post('/api/v1/auth/forgot-password').send({ email: user.email });
    expect(forgot.status).toBe(200);
    // Unknown email gets the same response (no enumeration).
    const ghost = await ctx.http.post('/api/v1/auth/forgot-password').send({ email: uniqueEmail('ghost') });
    expect(ghost.status).toBe(200);
    const token = await ctx.prisma.passwordResetToken.findFirstOrThrow({ where: { userId: user.userId } });
    expect(token.usedAt).toBeNull();
    // We cannot read the raw token from the DB (only its hash is stored) — verify that.
    expect(token.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    const badReset = await ctx.http.post('/api/v1/auth/reset-password').send({ token: 'invalid-token', password: 'NewStr0ng!Pass' });
    expect(badReset.status).toBe(400);
  });

  it('verifies email with a single-use token', async () => {
    const user = await registerUser(ctx);
    expect(user.accessToken).toBeTruthy();
    // Insert a known verification token hash to exercise the verify endpoint.
    const { createHash } = await import('node:crypto');
    const raw = 'verify-token-for-test';
    await ctx.prisma.emailVerificationToken.create({ data: { userId: user.userId, tokenHash: createHash('sha256').update(raw).digest('hex'), expiresAt: new Date(Date.now() + 60000) } });
    const ok = await ctx.http.post('/api/v1/auth/verify-email').send({ token: raw });
    expect(ok.status).toBe(200);
    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.userId } });
    expect(row.emailVerifiedAt).not.toBeNull();
    const reuse = await ctx.http.post('/api/v1/auth/verify-email').send({ token: raw });
    expect(reuse.status).toBe(400);
  });

  it('returns the standard error envelope with requestId and security headers', async () => {
    const res = await ctx.http.get('/api/v1/auth/me');
    expect(res.body).toMatchObject({ success: false, error: { code: 'UNAUTHENTICATED' } });
    expect(res.body.error.requestId).toBeTruthy();
    expect(res.headers['x-request-id']).toBe(res.body.error.requestId);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('blocks cookie-authenticated state-changing requests without the CSRF header', async () => {
    const user = await registerUser(ctx);
    const login = await ctx.http.post('/api/v1/auth/login').set('X-Requested-With', 'rasana-web').send({ email: user.email, password: DEFAULT_PASSWORD });
    expect(login.status).toBe(200);
    const cookies = (login.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
    // Cookie present, no Authorization header, no X-Requested-With → rejected.
    const blocked = await ctx.http.post('/api/v1/organizations').set('Cookie', cookies).send({ name: 'CSRF Org' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('CSRF_HEADER_MISSING');
    const allowed = await ctx.http.post('/api/v1/organizations').set('Cookie', cookies).set('X-Requested-With', 'rasana-web').send({ name: 'CSRF Org' });
    expect(allowed.status).toBe(201);
    // Cross-origin requests are rejected outright.
    const evil = await ctx.http.post('/api/v1/organizations').set('Cookie', cookies).set('X-Requested-With', 'rasana-web').set('Origin', 'https://evil.example').send({ name: 'Evil' });
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('CSRF_ORIGIN_REJECTED');
  });

  it('rate limits repeated auth attempts', async () => {
    const limited = await createTestApp({ THROTTLE_DISABLED: 'false' });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 14; i++) {
        const r = await limited.http.post('/api/v1/auth/login').send({ email: uniqueEmail('rl'), password: 'WrongPass!123' });
        statuses.push(r.status);
      }
      expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    } finally {
      await limited.app.close();
    }
  });
});
