import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { Queue } from 'bullmq';
import { IntegrationsService } from '../src/modules/integrations/integrations.service';
import { RedisService } from '../src/common/redis/redis.service';
import { AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { auth, createOrg, createTestApp, registerUser, resetDatabase, TestContext, uniqueEmail } from './test-app';

/**
 * A local stand-in for the Basalam Open API (openapi.basalam.com + auth.basalam.com) that speaks the
 * documented wire protocol (paths, query params, payloads, response shapes from the official OpenAPI spec).
 * It lets the e2e suite exercise the REAL BasalamAdapter + SyncEngine over HTTP — no adapter code is mocked.
 */
class FakeBasalam {
  server!: Server;
  baseUrl = '';
  requests: { method: string; url: string; headers: IncomingMessage['headers']; body: string }[] = [];
  validToken = 'basalam-pat-valid-token-0123456789';
  accessToken = 'oauth-access-token-xyz';
  refreshToken = 'oauth-refresh-token-abc';
  failNextProducts = 0;
  rateLimitNextOrders = 0;
  products: Record<string, unknown>[] = [];
  parcels: Record<string, unknown>[] = [];
  actions: { setPrepared: string[]; setPosted: { id: string; body: Record<string, unknown> }[] } = { setPrepared: [], setPosted: [] };
  createdProducts: Record<string, unknown>[] = [];
  patchedProducts: { id: string; body: Record<string, unknown> }[] = [];

  async start(): Promise<void> {
    this.server = createServer((req, res) => this.handle(req, res));
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.baseUrl = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }
  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', this.baseUrl);
      this.requests.push({ method: req.method ?? 'GET', url: url.pathname + url.search, headers: req.headers, body: raw });
      const authHeader = req.headers.authorization ?? '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';

      // --- Auth server (auth.basalam.com) ---
      if (url.pathname === '/oauth/token' && req.method === 'POST') {
        const body = JSON.parse(raw || '{}');
        if (body.grant_type === 'authorization_code') {
          if (body.code !== 'good-code' || body.client_id !== 'client-123' || body.client_secret !== 'secret-456') return this.json(res, 400, { error: 'invalid_grant' });
          if (body.code_verifier || body.code_challenge) return this.json(res, 400, { error: 'invalid_request', detail: 'PKCE is not supported' });
          return this.json(res, 200, { token_type: 'Bearer', access_token: this.accessToken, expires_in: 31622400, refresh_token: this.refreshToken });
        }
        // Basalam does not document a refresh_token grant — the real server errors on it.
        return this.json(res, 400, { error: 'unsupported_grant_type' });
      }
      if (url.pathname === '/whoami') {
        if (bearer !== this.accessToken) return this.json(res, 401, {});
        return this.json(res, 200, { id: '123456', name: 'کاربر نمونه', hash_id: 'abc123' });
      }

      // --- API gateway (openapi.basalam.com) ---
      const valid = bearer === this.validToken || bearer === this.accessToken;
      if (!valid) return this.json(res, 401, { detail: 'Unauthorized' });
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => this.json(res, status, body, headers);

      if (url.pathname === '/v1/users/me' && req.method === 'GET') {
        return send(200, { id: 123456, hash_id: 'abc123', username: 'sample-user', name: 'کاربر نمونه', vendor: { id: 78910, identifier: 'sample-vendor', title: 'غرفه نمونه' } });
      }
      if (url.pathname === '/v1/categories' && req.method === 'GET') {
        return send(200, { data: [{ id: 100, title: 'پوشاک', children: [{ id: 101, title: 'تیشرت', children: [] }] }] });
      }
      if (url.pathname === '/v1/vendors/78910/products' && req.method === 'GET') {
        if (this.failNextProducts > 0) { this.failNextProducts -= 1; return send(503, { detail: 'upstream unavailable' }); }
        const page = Number(url.searchParams.get('page') ?? '1');
        const perPage = Number(url.searchParams.get('per_page') ?? '10');
        const start = (page - 1) * perPage;
        const slice = this.products.slice(start, start + perPage);
        return send(200, { data: slice, total_count: this.products.length, result_count: slice.length, total_page: Math.ceil(this.products.length / perPage), page, per_page: perPage });
      }
      if (url.pathname === '/v1/vendors/78910/products' && req.method === 'POST') {
        const body = JSON.parse(raw || '{}');
        this.createdProducts.push(body);
        const created = { id: 555001, title: body.name, price: body.primary_price, inventory: body.stock, status: { name: 'منتشر نشده', value: body.status }, sku: body.sku, photo: null, published: false, category_id: body.category_id, variant: null };
        this.products.unshift(created);
        return send(200, created);
      }
      const patchMatch = /^\/v1\/products\/(\d+)$/.exec(url.pathname);
      if (patchMatch && req.method === 'PATCH') {
        const body = JSON.parse(raw || '{}');
        this.patchedProducts.push({ id: patchMatch[1], body });
        return send(200, { id: Number(patchMatch[1]), title: body.name ?? 'x', price: body.primary_price ?? 1, inventory: body.stock ?? 0, status: { name: 'به‌روزرسانی شد', value: body.status ?? 2976 }, sku: body.sku ?? null, photo: null, published: true, category_id: body.category_id ?? 100, variant: null });
      }
      if (url.pathname === '/v1/vendor-parcels' && req.method === 'GET') {
        if (this.rateLimitNextOrders > 0) { this.rateLimitNextOrders -= 1; return send(429, { detail: 'Too Many Requests' }, { 'Retry-After': '0' }); }
        if (url.searchParams.get('items.vendor_ids') !== '78910') return send(422, { detail: 'items.vendor_ids is required' });
        const perPage = Math.min(30, Number(url.searchParams.get('per_page') ?? '10'));
        const cursor = url.searchParams.get('cursor');
        const start = cursor ? Number(cursor) : 0;
        const slice = this.parcels.slice(start, start + perPage);
        const next = start + perPage < this.parcels.length ? String(start + perPage) : null;
        return send(200, { data: slice, next_cursor: next, previous_cursor: null });
      }
      const prep = /^\/v1\/vendor-parcels\/(\d+)\/set-preparation$/.exec(url.pathname);
      if (prep && req.method === 'POST') {
        this.actions.setPrepared.push(prep[1]);
        return send(200, { result: true });
      }
      const posted = /^\/v1\/vendor-parcels\/(\d+)\/set-posted$/.exec(url.pathname);
      if (posted && req.method === 'POST') {
        const body = JSON.parse(raw || '{}');
        if (typeof body.shipping_method !== 'number') return send(422, { detail: 'shipping_method must be an integer' });
        this.actions.setPosted.push({ id: posted[1], body });
        return send(200, { result: { ok: true } });
      }
      return send(404, { detail: 'Not Found' });
    });
  }
}

function parcel(id: number, statusId: number, statusTitle: string, createdAt: string, opts: { paidAt?: string | null } = {}) {
  return {
    id,
    total_items_price: 300000,
    created_at: createdAt,
    updated_at: createdAt,
    weight: 500,
    estimate_send_at: createdAt,
    vendor: { id: 78910, identifier: 'sample-vendor', title: 'غرفه نمونه', city: { id: 1, title: 'تهران' }, owner: { id: 123456, hash_id: 'abc123', name: 'کاربر نمونه' } },
    order: {
      id: 9000 + id,
      paid_at: opts.paidAt === undefined ? createdAt : opts.paidAt,
      created_at: createdAt,
      customer: {
        recipient: { name: `مشتری ${id}`, mobile: `0912000${String(id).padStart(4, '0')}`, postal_code: '1234567890', postal_address: 'خیابان نمونه، کوچه ۲', house_number: '12', house_unit: '3' },
        city: { id: 1, title: 'تهران' },
        user: { id: 7000 + id, hash_id: `hash${id}`, name: `مشتری ${id}` },
      },
    },
    status: { id: statusId, title: statusTitle },
    shipping_method: { current: { id: 4040, title: 'تیپاکس' }, default: { id: 4040, title: 'تیپاکس' } },
    items: [
      {
        id: id * 10 + 1,
        title: 'تیشرت نخی',
        quantity: 2,
        weight: 250,
        price: 150000,
        product: { id: 24018670, name: 'تیشرت نخی', category_id: 101, photos: [] },
        variation: { id: 11, properties: [{ property: { id: 1, title: 'سایز', type: 'select' }, value: { id: 2, title: 'L', value: 'L' } }] },
      },
    ],
    post_receipt: statusId === 3238 ? { id: 1, tracking_code: 'TRK-9988', created_at: createdAt, updated_at: createdAt, editable: false, edited: false } : null,
  };
}

function product(id: number, overrides: Record<string, unknown> = {}) {
  return {
    id, category_id: 101, title: `محصول ${id}`, price: 150000, primary_price: 150000, photo: { id: 1, original: `https://example.com/${id}.jpg`, xs: '', sm: '', md: '', lg: '' },
    status: { name: 'در دسترس', value: 2976 }, inventory: 12, preparation_day: 3, published: true, net_weight: 300, packaged_weight: 400,
    variant: [{ id: 501, price: 150000, primary_price: 150000, stock: 12, sku: `V-${id}`, properties: [{ property: { id: 1, title: 'سایز' }, value: { id: 2, title: 'L', value: 'L' } }] }],
    sku: `BSL-SKU-${id}`, is_wholesale: false, ...overrides,
  };
}

describe('Basalam integration (e2e, real adapter over HTTP against a local spec-compliant server)', () => {
  let ctx: TestContext;
  let fake: FakeBasalam;
  let owner: Awaited<ReturnType<typeof registerUser>>;
  let org: { id: string };
  let syncQueue: Queue;
  const H = () => auth(owner.accessToken, org.id);

  beforeAll(async () => {
    fake = new FakeBasalam();
    await fake.start();
    ctx = await createTestApp({
      BASALAM_API_BASE_URL: fake.baseUrl,
      BASALAM_AUTH_BASE_URL: fake.baseUrl,
      BASALAM_SSO_BASE_URL: fake.baseUrl,
      BASALAM_CLIENT_ID: 'client-123',
      BASALAM_CLIENT_SECRET: 'secret-456',
    });
  });
  afterAll(async () => {
    await syncQueue?.close();
    await ctx.app.close();
    await fake.stop();
  });
  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
    await ctx.prisma.syncLog.deleteMany({});
    if (!syncQueue) {
      const conn = ctx.app.get(RedisService).duplicateForQueue();
      syncQueue = new Queue('rasana-sync', { connection: conn, prefix: 'rasana' });
      await syncQueue.obliterate({ force: true }).catch(() => undefined);
    }
    fake.requests = [];
    fake.actions = { setPrepared: [], setPosted: [] };
    fake.createdProducts = [];
    fake.patchedProducts = [];
    fake.failNextProducts = 0;
    fake.rateLimitNextOrders = 0;
    fake.products = [product(1), product(2, { title: 'محصول دوم', inventory: 5, sku: 'BSL-SKU-2', variant: [] }), product(3, { title: 'ناموجود', published: false, inventory: 0, sku: null, variant: [] })];
    fake.parcels = [
      parcel(101, 3739, 'جدید', '2026-12-01T10:00:00Z'),
      parcel(102, 3237, 'در حال آماده سازی', '2026-12-02T10:00:00Z'),
      parcel(103, 3238, 'ارسال شده', '2026-12-03T10:00:00Z'),
      parcel(104, 3195, 'رضایت', '2026-12-04T10:00:00Z'),
      parcel(105, 3067, 'لغو', '2026-12-05T10:00:00Z'),
      parcel(106, 4633, 'درخواست لغو مشتری', '2026-12-06T10:00:00Z'),
    ];
    owner = await registerUser(ctx, uniqueEmail('owner'));
    org = await createOrg(ctx, owner.accessToken, 'Basalam Store');
  });

  describe('connection', () => {
    it('connects with a Personal Access Token, stores the credential encrypted and never returns it', async () => {
      const bad = await ctx.http.post('/api/v1/integrations/basalam/connect-token').set(H()).send({ token: 'wrong-token-012345678901234567890123' });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe('TOKEN_REJECTED');

      const res = await ctx.http.post('/api/v1/integrations/basalam/connect-token').set(H()).send({ token: fake.validToken });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ provider: 'BASALAM', status: 'CONNECTED', authMode: 'PERSONAL_TOKEN', externalShopId: '78910', externalShopName: 'غرفه نمونه' });
      const body = JSON.stringify(res.body);
      expect(body).not.toContain(fake.validToken);
      expect(body).not.toContain('ciphertext');
      expect(body).not.toContain('accessToken');

      const cred = await ctx.prisma.integrationCredential.findFirstOrThrow({ where: { organizationId: org.id } });
      expect(cred.ciphertext).not.toContain(fake.validToken);
      expect(cred.iv).toBeTruthy();
      expect(cred.authTag).toBeTruthy();
      // The PAT was sent as a Bearer token to GET /v1/users/me (documented).
      expect(fake.requests.some((r) => r.method === 'GET' && r.url === '/v1/users/me' && r.headers.authorization === `Bearer ${fake.validToken}`)).toBe(true);
    });

    it('runs the OAuth2 Authorization Code flow with state validation and no PKCE parameters', async () => {
      const start = await ctx.http.post('/api/v1/integrations/basalam/oauth/start').set(H()).send({});
      expect(start.status).toBe(200);
      const authUrl = new URL(start.body.data.authorizationUrl);
      expect(authUrl.pathname).toBe('/accounts/sso');
      expect(authUrl.searchParams.get('client_id')).toBe('client-123');
      expect(authUrl.searchParams.get('redirect_uri')).toBe('http://localhost:4000/api/v1/integrations/basalam/callback');
      expect(authUrl.searchParams.get('scope')).toBe('vendor.product.read vendor.product.write vendor.parcel.read vendor.parcel.write vendor.profile.read');
      expect(authUrl.searchParams.get('state')).toBe(start.body.data.state);
      expect(authUrl.searchParams.has('code_challenge')).toBe(false); // PKCE not documented by Basalam
      const state = start.body.data.state as string;

      // State is stored hashed, not in plaintext.
      const row = await ctx.prisma.oAuthState.findFirstOrThrow({ where: { organizationId: org.id } });
      expect(row.stateHash).toBe(createHash('sha256').update(state).digest('hex'));
      expect(row.codeVerifierEncrypted).toBeNull();

      // Wrong state → rejected.
      const badState = await ctx.http.post('/api/v1/integrations/basalam/oauth/complete').set(H()).send({ code: 'good-code', state: 'forged-state' });
      expect(badState.status).toBe(400);
      expect(badState.body.error.code).toBe('INVALID_STATE');

      // Another user cannot complete this user's flow.
      const other = await registerUser(ctx, uniqueEmail('other'));
      const otherOrg = await createOrg(ctx, other.accessToken, 'Other');
      const stolen = await ctx.http.post('/api/v1/integrations/basalam/oauth/complete').set(auth(other.accessToken, otherOrg.id)).send({ code: 'good-code', state });
      expect(stolen.status).toBe(403);
      expect(stolen.body.error.code).toBe('STATE_USER_MISMATCH');

      // Valid state + code → exchanged server-side (JSON body per docs), tokens encrypted, never returned.
      const done = await ctx.http.post('/api/v1/integrations/basalam/oauth/complete').set(H()).send({ code: 'good-code', state });
      expect(done.status).toBe(200);
      expect(done.body.data).toMatchObject({ shopName: 'غرفه نمونه', displayName: 'کاربر نمونه' });
      expect(JSON.stringify(done.body)).not.toContain(fake.accessToken);
      const tokenReq = fake.requests.find((r) => r.url === '/oauth/token')!;
      expect(JSON.parse(tokenReq.body)).toMatchObject({ grant_type: 'authorization_code', client_id: 'client-123', client_secret: 'secret-456', redirect_uri: 'http://localhost:4000/api/v1/integrations/basalam/callback', code: 'good-code' });
      const integration = await ctx.prisma.integration.findFirstOrThrow({ where: { organizationId: org.id } });
      expect(integration).toMatchObject({ status: 'CONNECTED', authMode: 'OAUTH', externalShopId: '78910', externalAccountId: '123456' });
      const cred = await ctx.prisma.integrationCredential.findFirstOrThrow({ where: { integrationId: integration.id } });
      expect(cred.ciphertext).not.toContain(fake.accessToken);
      expect(cred.expiresAt).not.toBeNull();

      // State is single-use.
      const replay = await ctx.http.post('/api/v1/integrations/basalam/oauth/complete').set(H()).send({ code: 'good-code', state });
      expect(replay.status).toBe(400);
    });

    it('disconnects locally and deletes stored credentials', async () => {
      await ctx.http.post('/api/v1/integrations/basalam/connect-token').set(H()).send({ token: fake.validToken });
      const list = await ctx.http.get('/api/v1/integrations').set(H());
      const id = list.body.data.integrations[0].id;
      const disc = await ctx.http.delete(`/api/v1/integrations/${id}`).set(H());
      expect(disc.status).toBe(200);
      expect(disc.body.data.status).toBe('DISCONNECTED');
      expect(await ctx.prisma.integrationCredential.count({ where: { integrationId: id } })).toBe(0);
      const sync = await ctx.http.post(`/api/v1/integrations/${id}/sync`).set(H()).send({ type: 'FULL' });
      expect(sync.status).toBe(400);
      expect(sync.body.error.code).toBe('INTEGRATION_NOT_CONNECTED');
    });

    it('exposes capabilities and explicitly lists unsupported features', async () => {
      const res = await ctx.http.get('/api/v1/integrations/providers').set(H());
      expect(res.status).toBe(200);
      const basalam = res.body.data[0];
      expect(basalam.capabilities).toMatchObject({ oauthAuthorizationCode: true, oauthPkce: false, tokenRevocation: false, personalAccessToken: true, productCreate: true, productUpdate: true, productDelete: false, orderCreate: false, orderCancel: false });
      const unsupported = basalam.capabilities.notes.filter((n: { supported: boolean }) => !n.supported).map((n: { feature: string }) => n.feature);
      expect(unsupported).toEqual(expect.arrayContaining(['Token revocation', 'PKCE', 'Order creation / cancellation via API', 'Product deletion via API']));
    });
  });

  describe('synchronization', () => {
    async function connect() {
      const res = await ctx.http.post('/api/v1/integrations/basalam/connect-token').set(H()).send({ token: fake.validToken });
      return res.body.data.id as string;
    }
    async function runSync(integrationId: string, type: 'PRODUCTS' | 'ORDERS' | 'FULL') {
      const res = await ctx.http.post(`/api/v1/integrations/${integrationId}/sync`).set(H()).send({ type });
      expect(res.status).toBe(202);
      // The API enqueued a BullMQ job on the real Redis (db 1) with the matching name and payload.
      const queued = await syncQueue.getJob(`sync-${res.body.data.id}`);
      expect(queued).toBeTruthy();
      expect(queued!.name).toBe(type === 'PRODUCTS' ? 'sync-products' : type === 'ORDERS' ? 'sync-orders' : 'sync-full');
      expect(queued!.data).toMatchObject({ syncJobId: res.body.data.id, organizationId: org.id, integrationId, type });
      await queued!.remove().catch(() => undefined);
      const summary = await ctx.app.get(SyncEngineToken).engine.runSyncJob(res.body.data.id);
      return { jobId: res.body.data.id as string, summary };
    }

    it('syncs products idempotently: creates, skips unchanged, updates changed, imports categories and variants', async () => {
      const id = await connect();
      const first = await runSync(id, 'PRODUCTS');
      expect(first.summary).toMatchObject({ status: 'COMPLETED', created: 3, updated: 0, skipped: 0, failed: 0 });
      const products = await ctx.prisma.product.findMany({ where: { organizationId: org.id }, include: { variants: true, category: true }, orderBy: { externalId: 'asc' } });
      expect(products).toHaveLength(3);
      const p1 = products.find((p) => p.externalId === '1')!;
      expect(p1).toMatchObject({ name: 'محصول 1', sku: 'BSL-SKU-1', stock: 12, status: 'ACTIVE', externalVendorId: '78910' });
      expect(p1.price).toBe(150000n);
      expect(p1.category?.externalId).toBe('101');
      expect(p1.category?.name).toBe('تیشرت');
      expect(p1.variants).toHaveLength(1);
      expect(p1.variants[0]).toMatchObject({ sku: 'V-1', stock: 12 });
      const p3 = products.find((p) => p.externalId === '3')!;
      expect(p3).toMatchObject({ status: 'DRAFT', stock: 0, sku: 'BSL-3' }); // unpublished + no SKU → fallback SKU
      // Imported categories (root + child).
      const cats = await ctx.prisma.category.findMany({ where: { organizationId: org.id, externalProvider: 'BASALAM' } });
      expect(cats.map((c) => c.externalId).sort()).toEqual(['100', '101']);

      // Second run: nothing changed → all skipped, no duplicates.
      const second = await runSync(id, 'PRODUCTS');
      expect(second.summary).toMatchObject({ status: 'COMPLETED', created: 0, updated: 0, skipped: 3 });
      expect(await ctx.prisma.product.count({ where: { organizationId: org.id } })).toBe(3);

      // Remote change: price + inventory of product 2 change → updated + inventory transaction recorded.
      fake.products[1] = product(2, { title: 'محصول دوم', inventory: 9, price: 175000, sku: 'BSL-SKU-2', variant: [] });
      const third = await runSync(id, 'PRODUCTS');
      expect(third.summary).toMatchObject({ status: 'COMPLETED', created: 0, updated: 1, skipped: 2 });
      const p2 = await ctx.prisma.product.findFirstOrThrow({ where: { organizationId: org.id, externalId: '2' }, include: { inventoryTransactions: { orderBy: { createdAt: 'asc' } } } });
      expect(p2.stock).toBe(9);
      expect(p2.price).toBe(175000n);
      expect(p2.inventoryTransactions.map((t) => [t.type, t.quantity, t.balanceAfter])).toEqual([['SYNC', 5, 5], ['SYNC', 4, 9]]);

      // Sync history & logs are persisted.
      const jobs = await ctx.http.get('/api/v1/integrations/sync-jobs').set(H());
      expect(jobs.body.data).toHaveLength(3);
      expect(jobs.body.data[0]).toMatchObject({ type: 'PRODUCTS', status: 'COMPLETED', updatedCount: 1 });
      const logs = await ctx.http.get('/api/v1/integrations/sync-logs').set(H()).query({ syncJobId: third.jobId });
      expect(logs.body.data.length).toBeGreaterThanOrEqual(2);
      const integration = await ctx.http.get(`/api/v1/integrations/${id}`).set(H());
      expect(integration.body.data.lastProductsSyncAt).toBeTruthy();
      expect(integration.body.data.status).toBe('CONNECTED');
    });

    it('syncs orders with cursor pagination, status mapping, idempotency and no duplicates', async () => {
      const id = await connect();
      // 35 parcels → forces cursor pagination (per_page max 30).
      const extra = Array.from({ length: 29 }, (_, i) => parcel(200 + i, 3739, 'جدید', '2026-12-07T10:00:00Z'));
      fake.parcels = [...fake.parcels, ...extra];
      const first = await runSync(id, 'ORDERS');
      expect(first.summary.status).toBe('COMPLETED');
      expect(first.summary.created).toBe(35);
      expect(fake.requests.filter((r) => r.url.startsWith('/v1/vendor-parcels?')).length).toBe(2); // two pages via cursor
      expect(fake.requests.some((r) => r.url.includes('items.vendor_ids=78910') && r.url.includes('per_page=30'))).toBe(true);

      const byExt = async (ext: string) => ctx.prisma.order.findFirstOrThrow({ where: { organizationId: org.id, externalId: ext }, include: { items: true, payments: true, statusHistory: true } });
      const o101 = await byExt('101');
      expect(o101).toMatchObject({ orderNumber: 'BSL-101', status: 'PENDING', paymentStatus: 'PAID', source: 'BASALAM', externalStatus: 'جدید', shippingMethod: 'تیپاکس', shippingCity: 'تهران' });
      expect(o101.subtotal).toBe(300000n);
      expect(o101.amountPaid).toBe(300000n);
      expect(o101.items).toHaveLength(1);
      expect(o101.items[0]).toMatchObject({ name: 'تیشرت نخی', quantity: 2, unitPrice: 150000n, total: 300000n });
      expect(o101.payments).toHaveLength(1);
      expect((await byExt('102')).status).toBe('CONFIRMED');
      expect((await byExt('103')).status).toBe('SHIPPED');
      expect((await byExt('103')).trackingCode).toBe('TRK-9988');
      expect((await byExt('104')).status).toBe('DELIVERED');
      expect((await byExt('105')).status).toBe('CANCELLED');
      // Status 4633 (customer cancel request) has no direct equivalent: stays PENDING, label kept.
      expect((await byExt('106'))).toMatchObject({ status: 'PENDING', externalStatus: 'درخواست لغو مشتری' });

      // Customers are de-duplicated per Basalam user id; 35 parcels → 35 customers (each unique user id).
      expect(await ctx.prisma.customer.count({ where: { organizationId: org.id, externalSource: 'BASALAM' } })).toBe(35);
      // Notifications were created for new marketplace orders.
      expect(await ctx.prisma.notification.count({ where: { organizationId: org.id, type: 'ORDER_CREATED' } })).toBe(35);

      // Re-running with no remote changes creates nothing new.
      const second = await runSync(id, 'ORDERS');
      expect(second.summary).toMatchObject({ created: 0, updated: 0, skipped: 35 });
      expect(await ctx.prisma.order.count({ where: { organizationId: org.id } })).toBe(35);

      // Remote status change: 101 → PREPARATION_IN_PROGRESS; 102 → POSTED with tracking.
      fake.parcels[0] = parcel(101, 3237, 'در حال آماده سازی', '2026-12-01T10:00:00Z');
      fake.parcels[1] = parcel(102, 3238, 'ارسال شده', '2026-12-02T10:00:00Z');
      const third = await runSync(id, 'ORDERS');
      expect(third.summary).toMatchObject({ created: 0, updated: 2, skipped: 33 });
      expect((await byExt('101')).status).toBe('CONFIRMED');
      expect((await byExt('102')).status).toBe('SHIPPED');
      // History keeps the transitions observed by Rasana (PENDING→CONFIRMED→SHIPPED; intermediate PROCESSING is local-only).
      expect((await byExt('102')).statusHistory.map((h) => h.toStatus)).toEqual(expect.arrayContaining(['CONFIRMED', 'SHIPPED']));
      // Customer stats updated.
      const c101 = await ctx.prisma.customer.findFirstOrThrow({ where: { organizationId: org.id, externalId: '7101' } }); // user ids are 7000 + parcel id
      expect(c101).toMatchObject({ orderCount: 1, totalSpent: 300000n });
    });

    it('retries transient upstream failures (503) and honours 429 Retry-After', async () => {
      const id = await connect();
      fake.failNextProducts = 2; // two 503s then success (engine attempts = 4)
      fake.rateLimitNextOrders = 1; // one 429 then success
      const res = await ctx.http.post(`/api/v1/integrations/${id}/sync`).set(H()).send({ type: 'FULL' });
      expect(res.status).toBe(202);
      const summary = await ctx.app.get(SyncEngineToken).engine.runSyncJob(res.body.data.id);
      // FULL = products (3 created) + orders (6 created in this fresh org).
      expect(summary).toMatchObject({ status: 'COMPLETED', created: 9, failed: 0 });
      expect(fake.requests.filter((r) => r.url.startsWith('/v1/vendors/78910/products')).length).toBe(3); // 2× 503 + 1 success
      expect(fake.requests.filter((r) => r.url.startsWith('/v1/vendor-parcels')).length).toBe(2); // 1× 429 + 1 success
      const logs = await ctx.http.get('/api/v1/integrations/sync-logs').set(H()).query({ syncJobId: res.body.data.id, level: 'WARN' });
      expect(logs.body.data.length).toBeGreaterThanOrEqual(2);
      expect(logs.body.data.some((l: { message: string }) => l.message.includes('retrying'))).toBe(true);
    });

    it('marks the integration as ERROR on authentication failure and records the failed job', async () => {
      const id = await connect();
      fake.validToken = 'rotated-token-invalidates-old-one-000'; // stored PAT no longer accepted → 401
      const res = await ctx.http.post(`/api/v1/integrations/${id}/sync`).set(H()).send({ type: 'PRODUCTS' });
      const summary = await ctx.app.get(SyncEngineToken).engine.runSyncJob(res.body.data.id);
      fake.validToken = 'basalam-pat-valid-token-0123456789';
      expect(summary.status).toBe('FAILED');
      expect(summary.errorMessage).toContain('UNAUTHORIZED');
      const integration = await ctx.http.get(`/api/v1/integrations/${id}`).set(H());
      expect(integration.body.data.status).toBe('ERROR');
      expect(integration.body.data.lastError).toContain('UNAUTHORIZED');
      // Failed jobs can be retried once the credential works again.
      const retry = await ctx.http.post(`/api/v1/integrations/sync-jobs/${res.body.data.id}/retry`).set(H()).send({});
      expect(retry.status).toBe(200);
      const ok = await ctx.app.get(SyncEngineToken).engine.runSyncJob(res.body.data.id);
      expect(ok.status).toBe('COMPLETED');
      expect((await ctx.http.get(`/api/v1/integrations/${id}`).set(H())).body.data.status).toBe('CONNECTED');
    });

    it('prevents duplicate concurrent sync jobs (idempotent enqueue)', async () => {
      const id = await connect();
      const a = await ctx.http.post(`/api/v1/integrations/${id}/sync`).set(H()).send({ type: 'FULL' });
      expect(a.status).toBe(202);
      const b = await ctx.http.post(`/api/v1/integrations/${id}/sync`).set(H()).send({ type: 'FULL' });
      expect(b.status).toBe(202);
      expect(b.body.data.id).toBe(a.body.data.id); // same active job returned
      expect(b.body.data.alreadyRunning).toBe(true);
      const count = await ctx.prisma.syncJob.count({ where: { integrationId: id, status: 'QUEUED' } });
      expect(count).toBe(1);
      // A different type is allowed concurrently.
      const c = await ctx.http.post(`/api/v1/integrations/${id}/sync`).set(H()).send({ type: 'ORDERS' });
      expect(c.body.data.id).not.toBe(a.body.data.id);
    });

    it('pushes product status changes and creates new products on Basalam using documented payloads', async () => {
      const id = await connect();
      await runSync(id, 'PRODUCTS');
      const synced = await ctx.prisma.product.findFirstOrThrow({ where: { organizationId: org.id, externalId: '1' } });
      await ctx.http.patch(`/api/v1/products/${synced.id}`).set(H()).send({ price: 165000, status: 'ACTIVE' });
      const pushed = await ctx.http.post(`/api/v1/products/${synced.id}/push-to-basalam`).set(H()).send({});
      expect(pushed.status).toBe(200);
      expect(pushed.body.data).toEqual({ action: 'updated', externalId: '1' });
      const patchReq = fake.patchedProducts.find((p) => p.id === '1')!;
      expect(patchReq.body).toMatchObject({ primary_price: 165000, stock: 12, status: 2976 }); // 2976 = published (documented)

      // A new local product in a Basalam-linked category is created via POST /v1/vendors/{vendor_id}/products.
      const cat = await ctx.prisma.category.findFirstOrThrow({ where: { organizationId: org.id, externalId: '101' } });
      const created = await ctx.http.post('/api/v1/products').set(H()).send({ name: 'محصول محلی', sku: 'LOCAL-1', price: 99000, stock: 4, status: 'ACTIVE', categoryId: cat.id, weight: 200 });
      const pushNew = await ctx.http.post(`/api/v1/products/${created.body.data.id}/push-to-basalam`).set(H()).send({});
      expect(pushNew.status).toBe(200);
      expect(pushNew.body.data).toEqual({ action: 'created', externalId: '555001' });
      const createReq = fake.createdProducts[0];
      // CreateProductSchema required fields: name, category_id, status, preparation_days, package_weight, is_wholesale.
      expect(createReq).toMatchObject({ name: 'محصول محلی', category_id: 101, status: 2976, preparation_days: 3, package_weight: 300, is_wholesale: false, primary_price: 99000, stock: 4, sku: 'LOCAL-1' });
      expect(createReq).not.toHaveProperty('price');
      expect(createReq).not.toHaveProperty('stock_quantity');

      // A product without a Basalam-mapped category cannot be created remotely.
      const localOnly = await ctx.http.post('/api/v1/products').set(H()).send({ name: 'بدون دسته', sku: 'LOCAL-2', price: 1000, stock: 1 });
      const fail = await ctx.http.post(`/api/v1/products/${localOnly.body.data.id}/push-to-basalam`).set(H()).send({});
      expect(fail.status).toBe(400);
      expect(fail.body.error.code).toBe('MARKETPLACE_PUSH_FAILED');
    });

    it('pushes CONFIRMED and SHIPPED transitions of marketplace orders to Basalam (set-preparation / set-posted)', async () => {
      const id = await connect();
      await runSync(id, 'ORDERS');
      const o101 = await ctx.prisma.order.findFirstOrThrow({ where: { organizationId: org.id, externalId: '101' } });
      const confirm = await ctx.http.patch(`/api/v1/orders/${o101.id}/status`).set(H()).send({ status: 'CONFIRMED' });
      expect(confirm.status).toBe(200);
      expect(fake.actions.setPrepared).toEqual(['101']);
      expect(fake.requests.some((r) => r.method === 'POST' && r.url === '/v1/vendor-parcels/101/set-preparation')).toBe(true);

      const processing = await ctx.http.patch(`/api/v1/orders/${o101.id}/status`).set(H()).send({ status: 'PROCESSING' });
      expect(processing.status).toBe(200);
      // Shipping without a shipping method is rejected for marketplace orders (Basalam requires it).
      const noMethod = await ctx.http.patch(`/api/v1/orders/${o101.id}/status`).set(H()).send({ status: 'SHIPPED', trackingCode: 'TRK-1' });
      expect(noMethod.status).toBe(400);
      expect(noMethod.body.error.code).toBe('MARKETPLACE_SYNC_FAILED');
      expect((await ctx.prisma.order.findUniqueOrThrow({ where: { id: o101.id } })).status).toBe('PROCESSING');

      const shipped = await ctx.http.patch(`/api/v1/orders/${o101.id}/status`).set(H()).send({ status: 'SHIPPED', trackingCode: 'TRK-1', shippingMethod: 'TIPAX' });
      expect(shipped.status).toBe(200);
      expect(shipped.body.data.status).toBe('SHIPPED');
      // TIPAX = 4040 per PostedOrderRequestV3.
      expect(fake.actions.setPosted).toEqual([{ id: '101', body: { shipping_method: 4040, tracking_code: 'TRK-1' } }]);

      // Unknown shipping method name is rejected before calling Basalam.
      const o102 = await ctx.prisma.order.findFirstOrThrow({ where: { organizationId: org.id, externalId: '102' } });
      await ctx.http.patch(`/api/v1/orders/${o102.id}/status`).set(H()).send({ status: 'PROCESSING' });
      const badMethod = await ctx.http.patch(`/api/v1/orders/${o102.id}/status`).set(H()).send({ status: 'SHIPPED', shippingMethod: 'TELEPORT' });
      expect(badMethod.status).toBe(400);
      expect(badMethod.body.error.message).toContain('shippingMethod');
    });
  });
});

const SyncEngineToken = IntegrationsService;
void 0;
