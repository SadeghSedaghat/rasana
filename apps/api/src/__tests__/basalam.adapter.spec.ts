import { BasalamAdapter, BASALAM_PRODUCT_STATUS, mapBasalamParcel, mapBasalamProduct } from '@rasana/shared';
import { AdapterContext, IntegrationError } from '@rasana/shared';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

function makeAdapter(handler: (url: URL, init: RequestInit) => Response | Promise<Response>, config: Partial<ConstructorParameters<typeof BasalamAdapter>[0]> = {}) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as typeof fetch;
  const adapter = new BasalamAdapter({ apiBaseUrl: 'https://openapi.basalam.com', authBaseUrl: 'https://auth.basalam.com', ssoBaseUrl: 'https://basalam.com', fetchImpl, ...config });
  return { adapter, calls };
}

const ctx = (over: Partial<AdapterContext> = {}): AdapterContext => ({ accessToken: 'tok', shopId: '78910', ...over });

describe('BasalamAdapter', () => {
  describe('OAuth', () => {
    it('builds the documented SSO consent URL without PKCE parameters', () => {
      const { adapter } = makeAdapter(() => jsonResponse(200, {}));
      const url = new URL(adapter.getAuthorizationUrl!({ clientId: 'cid', redirectUri: 'https://app.example/cb', state: 'st4te', scopes: ['vendor.product.read', 'vendor.parcel.read'], codeChallenge: 'should-be-ignored', codeChallengeMethod: 'S256' }));
      expect(url.origin).toBe('https://basalam.com');
      expect(url.pathname).toBe('/accounts/sso');
      expect(url.searchParams.get('client_id')).toBe('cid');
      expect(url.searchParams.get('scope')).toBe('vendor.product.read vendor.parcel.read');
      expect(url.searchParams.get('redirect_uri')).toBe('https://app.example/cb');
      expect(url.searchParams.get('state')).toBe('st4te');
      expect(url.searchParams.has('code_challenge')).toBe(false);
      expect(url.searchParams.has('code_challenge_method')).toBe(false);
    });

    it('exchanges the authorization code server-side as documented JSON', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, { token_type: 'Bearer', access_token: 'at', expires_in: 31622400, refresh_token: 'rt' }));
      const before = Date.now();
      const tokens = await adapter.exchangeCodeForTokens!({ clientId: 'cid', clientSecret: 'csec', redirectUri: 'https://app.example/cb', code: 'the-code' });
      expect(calls[0].url.toString()).toBe('https://auth.basalam.com/oauth/token');
      expect(calls[0].init.method).toBe('POST');
      expect(JSON.parse(String(calls[0].init.body))).toEqual({ grant_type: 'authorization_code', client_id: 'cid', client_secret: 'csec', redirect_uri: 'https://app.example/cb', code: 'the-code' });
      expect(tokens.accessToken).toBe('at');
      expect(tokens.refreshToken).toBe('rt');
      expect(tokens.tokenType).toBe('Bearer');
      expect(tokens.expiresAt!.getTime()).toBeGreaterThanOrEqual(before + 31622400 * 1000);
    });

    it('maps OAuth errors (invalid_grant, invalid_client, 5xx) to typed IntegrationErrors', async () => {
      const invalidGrant = makeAdapter(() => jsonResponse(400, { error: 'invalid_grant' }));
      await expect(invalidGrant.adapter.exchangeCodeForTokens!({ clientId: 'c', clientSecret: 's', redirectUri: 'r', code: 'x' })).rejects.toMatchObject({ code: 'INVALID_GRANT' });
      const invalidClient = makeAdapter(() => jsonResponse(401, { error: 'invalid_client' }));
      await expect(invalidClient.adapter.exchangeCodeForTokens!({ clientId: 'c', clientSecret: 's', redirectUri: 'r', code: 'x' })).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
      const serverErr = makeAdapter(() => jsonResponse(500, {}));
      const err = await serverErr.adapter.exchangeCodeForTokens!({ clientId: 'c', clientSecret: 's', redirectUri: 'r', code: 'x' }).catch((e) => e);
      expect(err).toBeInstanceOf(IntegrationError);
      expect(err.code).toBe('SERVER_ERROR');
      expect(err.retryable).toBe(true);
    });

    it('attempts refresh with grant_type=refresh_token and keeps the previous refresh token when omitted', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, { token_type: 'Bearer', access_token: 'new-at', expires_in: 100 }));
      const tokens = await adapter.refreshCredentials!({ clientId: 'c', clientSecret: 's', refreshToken: 'old-rt' });
      expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'old-rt' });
      expect(tokens.accessToken).toBe('new-at');
      expect(tokens.refreshToken).toBe('old-rt');
    });

    it('reports revocation as unsupported', async () => {
      const { adapter } = makeAdapter(() => jsonResponse(200, {}));
      await expect(adapter.revokeCredentials!(ctx())).rejects.toMatchObject({ code: 'UNSUPPORTED' });
      expect(adapter.capabilities.tokenRevocation).toBe(false);
    });
  });

  describe('transport & error mapping', () => {
    it('sends Authorization: Bearer and Accept: application/json to the gateway', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, { id: 1, hash_id: 'h', username: 'u', name: 'N', vendor: { id: 78910, identifier: 'v', title: 'Shop' } }));
      const account = await adapter.authenticate(ctx({ accessToken: 'pat-xyz' }));
      expect(calls[0].url.toString()).toBe('https://openapi.basalam.com/v1/users/me');
      expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer pat-xyz');
      expect(account).toEqual({ externalAccountId: '1', displayName: 'N', username: 'u', externalShopId: '78910', shopName: 'Shop' });
    });

    it('maps 401/403/404/422/429/5xx/network to typed errors and honours Retry-After', async () => {
      const cases: [number, string, Record<string, string>?][] = [[401, 'UNAUTHORIZED'], [403, 'FORBIDDEN'], [404, 'NOT_FOUND'], [422, 'VALIDATION'], [429, 'RATE_LIMITED', { 'Retry-After': '7' }], [503, 'SERVER_ERROR']];
      for (const [status, code, headers] of cases) {
        const { adapter } = makeAdapter(() => jsonResponse(status, { detail: 'x' }, headers));
        const err = await adapter.getStore(ctx()).catch((e) => e);
        expect(err).toBeInstanceOf(IntegrationError);
        expect(err.code).toBe(code);
        expect(err.statusCode).toBe(status);
        if (code === 'RATE_LIMITED') {
          expect(err.retryAfterSeconds).toBe(7);
          expect(err.retryable).toBe(true);
        }
      }
      const network = makeAdapter(() => { throw new TypeError('fetch failed'); });
      await expect(network.adapter.getStore(ctx())).rejects.toMatchObject({ code: 'NETWORK', retryable: true });
    });

    it('refreshes once on 401 and replays the request', async () => {
      let count = 0;
      const { adapter } = makeAdapter(() => { count += 1; return count === 1 ? jsonResponse(401, {}) : jsonResponse(200, { id: 5, name: 'Refreshed', vendor: { id: 99, title: 'V' } }); });
      const onTokensRefreshed = jest.fn(async () => undefined);
      const refresh = jest.fn(async () => ({ accessToken: 'fresh', tokenType: 'Bearer', expiresAt: null }));
      const account = await adapter.getStore(ctx({ accessToken: 'stale', refresh, onTokensRefreshed }));
      expect(account.displayName).toBe('Refreshed');
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(onTokensRefreshed).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'fresh' }));
    });
  });

  describe('products', () => {
    it('lists vendor products with documented query parameters and maps the response', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, { data: [{ id: 24018670, category_id: 101, title: 'تیشرت', price: 100000, primary_price: 100000, photo: { id: 1, original: 'https://x/o.jpg' }, status: { name: 'در دسترس', value: 2976 }, inventory: 7, published: true, net_weight: 250, packaged_weight: 300, preparation_day: 2, sku: 'SKU-1', variant: [{ id: 9, primary_price: 100000, stock: 7, sku: 'SKU-1-L', properties: [{ property: { id: 1, title: 'سایز' }, value: { id: 2, title: 'L', value: 'L' } }] }] }], total_count: 1, result_count: 1, total_page: 1, page: 1, per_page: 50 }));
      const res = await adapter.getProducts(ctx(), { page: 2, perPage: 50 });
      expect(calls[0].url.pathname).toBe('/v1/vendors/78910/products');
      expect(calls[0].url.searchParams.get('page')).toBe('2');
      expect(calls[0].url.searchParams.get('per_page')).toBe('50');
      expect(calls[0].url.searchParams.get('sort')).toBe('id:desc');
      expect(res).toMatchObject({ page: 1, perPage: 50, totalCount: 1, totalPages: 1 });
      expect(res.items[0]).toMatchObject({ externalId: '24018670', title: 'تیشرت', sku: 'SKU-1', price: 100000, stock: 7, categoryExternalId: '101', photoUrl: 'https://x/o.jpg', brief: null });
      expect(res.items[0].variants).toEqual([{ externalId: '9', sku: 'SKU-1-L', price: null, primaryPrice: 100000, stock: 7, properties: [{ property: 'سایز', value: 'L' }] }]);
    });

    it('requires a vendor id for vendor-scoped calls', async () => {
      const { adapter } = makeAdapter(() => jsonResponse(200, {}));
      await expect(adapter.getProducts(ctx({ shopId: undefined }))).rejects.toMatchObject({ code: 'VALIDATION' });
    });

    it('builds CreateProductSchema payloads with all documented required fields', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, { id: 1, title: 'P', price: 1000, inventory: 2, status: { name: 'x', value: 2976 }, photo: null, sku: 'S', published: true }));
      await adapter.createProduct(ctx(), { title: 'P', price: 1000, stock: 2, sku: 'S', categoryExternalId: '101', weight: 400, published: true, photoIds: [11, 12] });
      const body = JSON.parse(String(calls[0].init.body));
      expect(calls[0].init.method).toBe('POST');
      expect(calls[0].url.pathname).toBe('/v1/vendors/78910/products');
      expect(body).toEqual({ name: 'P', category_id: 101, status: BASALAM_PRODUCT_STATUS.PUBLISHED, preparation_days: 3, package_weight: 500, is_wholesale: false, primary_price: 1000, stock: 2, sku: 'S', weight: 400, photo: 11, photos: [11, 12] });
      // Missing category → validation error (category_id is required by the API).
      await expect(adapter.createProduct(ctx(), { title: 'P', price: 1, stock: 1 })).rejects.toMatchObject({ code: 'VALIDATION' });
    });

    it('patches products via PATCH /v1/products/{id} with only the provided fields', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, { id: 42, title: 'New', price: 5, inventory: 3, status: { name: 'x', value: 3790 }, photo: null, sku: 'S', published: false }));
      await adapter.updateProduct(ctx(), '42', { price: 5, stock: 3, published: false });
      expect(calls[0].init.method).toBe('PATCH');
      expect(calls[0].url.pathname).toBe('/v1/products/42');
      expect(JSON.parse(String(calls[0].init.body))).toEqual({ primary_price: 5, stock: 3, status: 3790 });
    });

    it('reports product deletion as unsupported', async () => {
      const { adapter } = makeAdapter(() => jsonResponse(200, {}));
      await expect(adapter.deleteProduct!(ctx(), '1')).rejects.toMatchObject({ code: 'UNSUPPORTED' });
    });

    it('uploads product photos as multipart to POST /v1/files with file_type=product.photo', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, { id: 238300331 }));
      const res = await adapter.uploadProductImage!(ctx(), { buffer: Buffer.from('abc'), filename: 'a.jpg', mimeType: 'image/jpeg' });
      expect(res).toEqual({ id: '238300331' });
      expect(calls[0].url.pathname).toBe('/v1/files');
      const form = calls[0].init.body as FormData;
      expect(form.get('file_type')).toBe('product.photo');
      expect(form.get('file')).toBeTruthy();
    });

    it('flattens the category tree', async () => {
      const { adapter } = makeAdapter(() => jsonResponse(200, { data: [{ id: 1, title: 'Root', children: [{ id: 2, title: 'Child', children: [{ id: 3, title: 'Leaf' }] }] }] }));
      expect(await adapter.getCategories(ctx())).toEqual([{ externalId: '1', title: 'Root', parentExternalId: undefined }, { externalId: '2', title: 'Child', parentExternalId: '1' }, { externalId: '3', title: 'Leaf', parentExternalId: '2' }]);
    });

    it('mapBasalamProduct falls back for unpublished products', () => {
      const mapped = mapBasalamProduct({ id: 9, title: 'T', price: 10, inventory: 0, photo: null, published: false, sku: null });
      expect(mapped).toMatchObject({ externalId: '9', published: false, photoUrl: null, sku: undefined, variants: [] });
    });
  });

  describe('orders (vendor parcels)', () => {
    const rawParcel = {
      id: 500, total_items_price: 200000, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T11:00:00Z', estimate_send_at: '2026-12-03T10:00:00Z',
      status: { id: 3739, title: 'جدید' }, shipping_method: { current: { id: 1, title: 'پست' }, default: { id: 1, title: 'پست' } },
      order: { id: 1, paid_at: '2026-12-01T10:05:00Z', created_at: '2026-12-01T10:00:00Z', customer: { recipient: { name: 'علی', mobile: '0912', postal_code: '123', postal_address: 'خیابان', house_number: '5', house_unit: '2' }, city: { id: 1, title: 'تهران' }, user: { id: 77, hash_id: 'h', name: 'علی' } } },
      items: [{ id: 1, title: 'کتاب', quantity: 3, weight: 100, price: 50000, product: { id: 9, name: 'کتاب', category_id: 1, photos: [] }, variation: null }],
      post_receipt: null, vendor: { id: 78910 },
    };

    it('lists parcels with the required items.vendor_ids parameter, cursor and per_page ≤ 30', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, { data: [rawParcel], next_cursor: 'abc', previous_cursor: null }));
      const res = await adapter.getOrders(ctx(), { cursor: 'prev', perPage: 100, createdSince: new Date('2026-11-01T00:00:00Z') });
      expect(calls[0].url.pathname).toBe('/v1/vendor-parcels');
      expect(calls[0].url.searchParams.get('items.vendor_ids')).toBe('78910');
      expect(calls[0].url.searchParams.get('per_page')).toBe('30');
      expect(calls[0].url.searchParams.get('cursor')).toBe('prev');
      expect(calls[0].url.searchParams.get('created_at[gte]')).toBe('2026-11-01T00:00:00.000Z');
      expect(res.nextCursor).toBe('abc');
      expect(res.items[0]).toMatchObject({ externalId: '500', orderNumber: 'BSL-500', statusCode: 3739, statusTitle: 'جدید', totalItemsPrice: 200000, total: 200000, shippingMethod: 'پست' });
      expect(res.items[0].customer).toEqual({ externalId: '77', name: 'علی', phone: '0912', city: 'تهران', province: undefined, address: 'خیابان، پلاک 5، واحد 2', postalCode: '123' });
      expect(res.items[0].items[0]).toMatchObject({ externalId: '1', title: 'کتاب', quantity: 3, unitPrice: 50000, total: 150000, productExternalId: '9' });
    });

    it('reads a single parcel', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, rawParcel));
      const order = await adapter.getOrder!(ctx(), '500');
      expect(calls[0].url.pathname).toBe('/v1/vendor-parcels/500');
      expect(order.externalId).toBe('500');
    });

    it('maps parcels with missing optional data safely', () => {
      const mapped = mapBasalamParcel({ id: 1, total_items_price: 0, order: { id: 1, paid_at: null, created_at: '2026-01-01T00:00:00Z', customer: { recipient: { name: 'X' }, user: { id: 1 } } }, items: [] } as never);
      expect(mapped.customer).toMatchObject({ name: 'X', phone: undefined, address: undefined });
      expect(mapped.total).toBe(0);
      expect(mapped.paidAt).toBeNull();
    });

    it('confirms a parcel with POST /set-preparation and treats result=false as an error', async () => {
      const ok = makeAdapter(() => jsonResponse(200, { result: true }));
      await ok.adapter.markOrderPreparing!(ctx(), '500');
      expect(ok.calls[0].init.method).toBe('POST');
      expect(ok.calls[0].url.pathname).toBe('/v1/vendor-parcels/500/set-preparation');
      const rejected = makeAdapter(() => jsonResponse(200, { result: false }));
      await expect(rejected.adapter.markOrderPreparing!(ctx(), '500')).rejects.toMatchObject({ code: 'VALIDATION' });
    });

    it('registers shipment with the numeric shipping_method code and optional tracking_code', async () => {
      const { adapter, calls } = makeAdapter(() => jsonResponse(200, { result: { ok: true } }));
      await adapter.markOrderShipped!(ctx(), '500', { trackingCode: 'TRK-1', shippingMethod: 'POSTEX' });
      expect(calls[0].url.pathname).toBe('/v1/vendor-parcels/500/set-posted');
      expect(JSON.parse(String(calls[0].init.body))).toEqual({ shipping_method: 7076, tracking_code: 'TRK-1' });
      await adapter.markOrderShipped!(ctx(), '500', { shippingMethod: 'TIPAX' });
      expect(JSON.parse(String(calls[1].init.body))).toEqual({ shipping_method: 4040 });
      await expect(adapter.markOrderShipped!(ctx(), '500', { shippingMethod: 'NOT_A_METHOD' })).rejects.toMatchObject({ code: 'VALIDATION' });
      await expect(adapter.markOrderShipped!(ctx(), '500', {})).rejects.toMatchObject({ code: 'VALIDATION' });
    });
  });
});
