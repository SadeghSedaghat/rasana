import { auth, createOrg, createProduct, createTestApp, registerUser, resetDatabase, TestContext, uniqueEmail } from './test-app';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('Products, inventory, orders, customers, analytics (e2e)', () => {
  let ctx: TestContext;
  let owner: Awaited<ReturnType<typeof registerUser>>;
  let org: { id: string };
  const H = () => auth(owner.accessToken, org.id);

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
    owner = await registerUser(ctx, uniqueEmail('owner'));
    org = await createOrg(ctx, owner.accessToken, 'Commerce Co');
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('products', () => {
    it('creates a product, records the initial inventory transaction and validates input', async () => {
      const res = await ctx.http.post('/api/v1/products').set(H()).send({ name: 'T-Shirt', sku: 'tsh-001', price: 450000, stock: 25, status: 'ACTIVE', description: 'Cotton' });
      expect(res.status).toBe(201);
      expect(res.body.data.sku).toBe('TSH-001');
      expect(res.body.data.price).toBe('450000');
      expect(res.body.data.stock).toBe(25);
      const inv = await ctx.http.get(`/api/v1/products/${res.body.data.id}/inventory`).set(H());
      expect(inv.body.data).toHaveLength(1);
      expect(inv.body.data[0]).toMatchObject({ type: 'INITIAL', quantity: 25, balanceAfter: 25 });

      // Validation: negative price, float price, bad SKU, unknown field (mass assignment)
      expect((await ctx.http.post('/api/v1/products').set(H()).send({ name: 'Bad', sku: 'BAD-1', price: -5 })).status).toBe(422);
      expect((await ctx.http.post('/api/v1/products').set(H()).send({ name: 'Bad', sku: 'BAD-2', price: 10.5 })).status).toBe(422);
      expect((await ctx.http.post('/api/v1/products').set(H()).send({ name: 'Bad', sku: 'bad sku!', price: 10 })).status).toBe(422);
      expect((await ctx.http.post('/api/v1/products').set(H()).send({ name: 'Bad', sku: 'BAD-3', price: 10, organizationId: '00000000-0000-4000-8000-000000000000', stock: 999999 })).status).toBe(422);
      // Duplicate SKU within the org → 409
      const dup = await ctx.http.post('/api/v1/products').set(H()).send({ name: 'Dup', sku: 'TSH-001', price: 10 });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('SKU_TAKEN');
    });

    it('updates stock with an audited transaction and rejects negative stock', async () => {
      const p = await createProduct(ctx, owner.accessToken, org.id, { stock: 10 });
      const adj = await ctx.http.post(`/api/v1/products/${p.id}/inventory/adjust`).set(H()).send({ quantity: -4, reason: 'Damaged' });
      expect(adj.status).toBe(200);
      expect(adj.body.data).toEqual({ previousStock: 10, stock: 6 });
      const tooMuch = await ctx.http.post(`/api/v1/products/${p.id}/inventory/adjust`).set(H()).send({ quantity: -100 });
      expect(tooMuch.status).toBe(400);
      expect(tooMuch.body.error.code).toBe('INSUFFICIENT_STOCK');
      expect((await ctx.http.post(`/api/v1/products/${p.id}/inventory/adjust`).set(H()).send({ quantity: 0 })).status).toBe(400);
      const patch = await ctx.http.patch(`/api/v1/products/${p.id}`).set(H()).send({ stock: 20, price: 123456 });
      expect(patch.status).toBe(200);
      const inv = await ctx.http.get(`/api/v1/products/${p.id}/inventory`).set(H());
      expect(inv.body.data.map((t: { type: string; quantity: number; balanceAfter: number }) => [t.type, t.quantity, t.balanceAfter])).toEqual([['ADJUSTMENT', 14, 20], ['ADJUSTMENT', -4, 6], ['INITIAL', 10, 10]]);
    });

    it('lists with search, status/category filters, low-stock filter, sorting and pagination', async () => {
      const cat = await ctx.http.post('/api/v1/categories').set(H()).send({ name: 'Shoes' });
      await createProduct(ctx, owner.accessToken, org.id, { name: 'Alpha Shoe', sku: 'A-1', price: 300, stock: 1, lowStockThreshold: 5, categoryId: cat.body.data.id });
      await createProduct(ctx, owner.accessToken, org.id, { name: 'Beta Shoe', sku: 'B-2', price: 100, stock: 50, categoryId: cat.body.data.id });
      await createProduct(ctx, owner.accessToken, org.id, { name: 'Gamma Hat', sku: 'G-3', price: 200, stock: 30, status: 'DRAFT' });
      const search = await ctx.http.get('/api/v1/products').set(H()).query({ search: 'shoe' });
      expect(search.body.data).toHaveLength(2);
      const byStatus = await ctx.http.get('/api/v1/products').set(H()).query({ status: 'DRAFT' });
      expect(byStatus.body.data.map((p: { sku: string }) => p.sku)).toEqual(['G-3']);
      const byCat = await ctx.http.get('/api/v1/products').set(H()).query({ categoryId: cat.body.data.id });
      expect(byCat.body.data).toHaveLength(2);
      const low = await ctx.http.get('/api/v1/products').set(H()).query({ lowStock: 'true' });
      expect(low.body.data.map((p: { sku: string }) => p.sku)).toEqual(['A-1']);
      const sorted = await ctx.http.get('/api/v1/products').set(H()).query({ sortBy: 'price', sortOrder: 'asc' });
      expect(sorted.body.data.map((p: { price: string }) => p.price)).toEqual(['100', '200', '300']);
      const paged = await ctx.http.get('/api/v1/products').set(H()).query({ page: 2, perPage: 2, sortBy: 'price', sortOrder: 'asc' });
      expect(paged.body.data).toHaveLength(1);
      expect(paged.body.meta).toMatchObject({ page: 2, perPage: 2, total: 3, totalPages: 2 });
      // SQL-injection style input is treated as a literal string.
      const inj = await ctx.http.get('/api/v1/products').set(H()).query({ search: "'; DROP TABLE \"Product\"; --" });
      expect(inj.status).toBe(200);
      expect(inj.body.data).toHaveLength(0);
    });

    it('handles variants, bulk operations and soft delete', async () => {
      const created = await ctx.http.post('/api/v1/products').set(H()).send({ name: 'Hoodie', sku: 'HD-1', price: 800000, status: 'ACTIVE', variants: [{ sku: 'HD-1-S', stock: 3, price: 800000, attributes: ['سایز: S'] }, { sku: 'HD-1-L', stock: 7, attributes: ['سایز: L'] }] });
      expect(created.status).toBe(201);
      expect(created.body.data.stock).toBe(10);
      expect(created.body.data.variants).toHaveLength(2);
      expect(created.body.data.variantCount).toBe(2);

      const p1 = await createProduct(ctx, owner.accessToken, org.id);
      const p2 = await createProduct(ctx, owner.accessToken, org.id);
      const bulk = await ctx.http.post('/api/v1/products/bulk').set(H()).send({ ids: [p1.id, p2.id], action: 'archive' });
      expect(bulk.body.data.affected).toBe(2);
      const bulkStock = await ctx.http.post('/api/v1/products/bulk').set(H()).send({ ids: [p1.id], action: 'adjust_stock', quantity: -3 });
      expect(bulkStock.status).toBe(200);
      expect((await ctx.http.get(`/api/v1/products/${p1.id}`).set(H())).body.data.stock).toBe(7);

      expect((await ctx.http.delete(`/api/v1/products/${p1.id}`).set(H())).status).toBe(200);
      expect((await ctx.http.get(`/api/v1/products/${p1.id}`).set(H())).status).toBe(404);
      const list = await ctx.http.get('/api/v1/products').set(H());
      expect(list.body.data.map((p: { id: string }) => p.id)).not.toContain(p1.id);
    });

    it('uploads a real image, rejects non-images (magic-byte check) and serves it', async () => {
      const p = await createProduct(ctx, owner.accessToken, org.id);
      const ok = await ctx.http.post(`/api/v1/products/${p.id}/images`).set(H()).attach('file', PNG_1X1, { filename: 'tiny.png', contentType: 'image/png' });
      expect(ok.status).toBe(201);
      expect(ok.body.data.url).toMatch(/\/api\/v1\/uploads\/products\/[0-9a-f-]+\.png$/);
      expect(ok.body.data.isPrimary).toBe(true);
      const fake = await ctx.http.post(`/api/v1/products/${p.id}/images`).set(H()).attach('file', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), { filename: 'evil.svg', contentType: 'image/svg+xml' });
      expect(fake.status).toBe(400);
      expect(fake.body.error.code).toBe('UNSUPPORTED_FILE_TYPE');
      const spoofed = await ctx.http.post(`/api/v1/products/${p.id}/images`).set(H()).attach('file', Buffer.from('not really a png'), { filename: 'spoof.png', contentType: 'image/png' });
      expect(spoofed.status).toBe(400);
      const file = await ctx.http.get(new URL(ok.body.data.url).pathname);
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toBe('image/png');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      // Path traversal is rejected.
      expect((await ctx.http.get('/api/v1/uploads/products/..%2F..%2Fpackage.json')).status).toBe(404);
      // Removing the image works and is tenant scoped.
      expect((await ctx.http.delete(`/api/v1/products/${p.id}/images/${ok.body.data.id}`).set(H())).status).toBe(200);
    });
  });

  describe('orders', () => {
    it('computes totals server-side and ignores client-supplied prices', async () => {
      const p = await createProduct(ctx, owner.accessToken, org.id, { price: 100000, stock: 10 });
      const res = await ctx.http.post('/api/v1/orders').set(H()).send({ items: [{ productId: p.id, quantity: 3, unitPrice: 1, price: 1, total: 1 }], shippingTotal: 5000, discountTotal: 1000, subtotal: 1, total: 1 });
      // Unknown fields on nested items are rejected by whitelist validation.
      expect(res.status).toBe(422);
      const ok = await ctx.http.post('/api/v1/orders').set(H()).send({ items: [{ productId: p.id, quantity: 3 }], shippingTotal: 5000, discountTotal: 1000, total: 1, subtotal: 1, amountPaid: 999999 });
      expect(ok.status).toBe(422); // top-level mass assignment blocked
      const created = await ctx.http.post('/api/v1/orders').set(H()).send({ items: [{ productId: p.id, quantity: 3 }], shippingTotal: 5000, discountTotal: 1000 });
      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ status: 'PENDING', paymentStatus: 'UNPAID', subtotal: '300000', discountTotal: '1000', shippingTotal: '5000', total: '304000', amountPaid: '0' });
      // Stock is untouched until the order is confirmed.
      expect((await ctx.http.get(`/api/v1/products/${p.id}`).set(H())).body.data.stock).toBe(10);
    });

    it('enforces the order state machine and stock effects', async () => {
      const p = await createProduct(ctx, owner.accessToken, org.id, { price: 50000, stock: 5 });
      const order = (await ctx.http.post('/api/v1/orders').set(H()).send({ items: [{ productId: p.id, quantity: 2 }] })).body.data;
      const move = (status: string) => ctx.http.patch(`/api/v1/orders/${order.id}/status`).set(H()).send({ status });

      // Invalid transitions from PENDING
      expect((await move('SHIPPED')).status).toBe(400);
      expect((await move('DELIVERED')).status).toBe(400);
      expect((await move('REFUNDED')).status).toBe(400); // refund requires a paid order
      expect((await move('PROCESSING')).status).toBe(400);
      // PENDING → CONFIRMED decrements stock
      const confirmed = await move('CONFIRMED');
      expect(confirmed.status).toBe(200);
      expect((await ctx.http.get(`/api/v1/products/${p.id}`).set(H())).body.data.stock).toBe(3);
      // Skipping PROCESSING is not allowed
      expect((await move('DELIVERED')).status).toBe(400);
      expect((await move('PROCESSING')).status).toBe(200);
      expect((await move('SHIPPED')).status).toBe(200);
      expect((await move('DELIVERED')).status).toBe(200);
      // DELIVERED → REFUNDED requires payment
      const refundUnpaid = await move('REFUNDED');
      expect(refundUnpaid.status).toBe(400);
      expect(refundUnpaid.body.error.code).toBe('REFUND_REQUIRES_PAYMENT');
      // Record payment, then refund restores stock and flips payment status
      const pay = await ctx.http.post(`/api/v1/orders/${order.id}/payments`).set(H()).send({ amount: 100000, method: 'ONLINE' });
      expect(pay.status).toBe(201);
      expect(pay.body.data.paymentStatus).toBe('PAID');
      const refund = await move('REFUNDED');
      expect(refund.status).toBe(200);
      expect(refund.body.data.paymentStatus).toBe('REFUNDED');
      // Refunding a DELIVERED order does not restock automatically (goods reached the customer); stock stays at 3.
      expect((await ctx.http.get(`/api/v1/products/${p.id}`).set(H())).body.data.stock).toBe(3);
      // Terminal state
      expect((await move('CONFIRMED')).status).toBe(400);
      const history = refund.body.data.statusHistory.map((h: { toStatus: string }) => h.toStatus).reverse();
      expect(history).toEqual(['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'REFUNDED']);

      // A paid order refunded before delivery (CONFIRMED → REFUNDED) restores stock.
      const order2 = (await ctx.http.post('/api/v1/orders').set(H()).send({ items: [{ productId: p.id, quantity: 2 }], confirm: true })).body.data;
      expect((await ctx.http.get(`/api/v1/products/${p.id}`).set(H())).body.data.stock).toBe(1);
      expect((await ctx.http.post(`/api/v1/orders/${order2.id}/payments`).set(H()).send({ amount: 100000, method: 'ONLINE' })).status).toBe(201);
      const refund2 = await ctx.http.patch(`/api/v1/orders/${order2.id}/status`).set(H()).send({ status: 'REFUNDED', note: 'Out of stock' });
      expect(refund2.status).toBe(200);
      expect((await ctx.http.get(`/api/v1/products/${p.id}`).set(H())).body.data.stock).toBe(3);
    });

    it('restores stock when a confirmed order is cancelled and blocks overselling', async () => {
      const p = await createProduct(ctx, owner.accessToken, org.id, { price: 1000, stock: 3 });
      const order = (await ctx.http.post('/api/v1/orders').set(H()).send({ items: [{ productId: p.id, quantity: 3 }], confirm: true })).body.data;
      expect(order.status).toBe('CONFIRMED');
      expect((await ctx.http.get(`/api/v1/products/${p.id}`).set(H())).body.data.stock).toBe(0);
      // A second order for the same product is rejected while stock is 0.
      const oversell = await ctx.http.post('/api/v1/orders').set(H()).send({ items: [{ productId: p.id, quantity: 1 }] });
      expect(oversell.status).toBe(400);
      expect(oversell.body.error.code).toBe('INSUFFICIENT_STOCK');
      const cancelled = await ctx.http.patch(`/api/v1/orders/${order.id}/status`).set(H()).send({ status: 'CANCELLED', note: 'Customer changed mind' });
      expect(cancelled.status).toBe(200);
      expect((await ctx.http.get(`/api/v1/products/${p.id}`).set(H())).body.data.stock).toBe(3);
    });

    it('records partial payments and rejects overpayment', async () => {
      const p = await createProduct(ctx, owner.accessToken, org.id, { price: 100000, stock: 5 });
      const order = (await ctx.http.post('/api/v1/orders').set(H()).send({ items: [{ productId: p.id, quantity: 2 }] })).body.data;
      const part = await ctx.http.post(`/api/v1/orders/${order.id}/payments`).set(H()).send({ amount: 50000, method: 'CARD_TO_CARD', reference: 'TRX-1' });
      expect(part.status).toBe(201);
      expect(part.body.data).toMatchObject({ paymentStatus: 'UNPAID', amountPaid: '50000', total: '200000' });
      expect((await ctx.http.post(`/api/v1/orders/${order.id}/payments`).set(H()).send({ amount: 200000, method: 'ONLINE' })).status).toBe(400);
      const rest = await ctx.http.post(`/api/v1/orders/${order.id}/payments`).set(H()).send({ amount: 150000, method: 'ONLINE' });
      expect(rest.body.data).toMatchObject({ paymentStatus: 'PAID', amountPaid: '200000' });
      expect((await ctx.http.post(`/api/v1/orders/${order.id}/payments`).set(H()).send({ amount: 1, method: 'ONLINE' })).body.error.code).toBe('ORDER_ALREADY_PAID');
    });

    it('lists orders with filters, search, sorting and pagination and updates shipping', async () => {
      const customer = (await ctx.http.post('/api/v1/customers').set(H()).send({ name: 'Ali Rezaei', phone: '09121234567', city: 'Tehran' })).body.data;
      const p = await createProduct(ctx, owner.accessToken, org.id, { price: 20000, stock: 100 });
      const a = (await ctx.http.post('/api/v1/orders').set(H()).send({ customerId: customer.id, items: [{ productId: p.id, quantity: 1 }], shippingMethod: 'Post' })).body.data;
      await ctx.http.post('/api/v1/orders').set(H()).send({ items: [{ productId: p.id, quantity: 2 }] });
      await ctx.http.patch(`/api/v1/orders/${a.id}/status`).set(H()).send({ status: 'CONFIRMED' });

      const byStatus = await ctx.http.get('/api/v1/orders').set(H()).query({ status: 'CONFIRMED' });
      expect(byStatus.body.data).toHaveLength(1);
      expect(byStatus.body.data[0].id).toBe(a.id);
      const bySearch = await ctx.http.get('/api/v1/orders').set(H()).query({ search: 'Ali' });
      expect(bySearch.body.data).toHaveLength(1);
      const byCustomer = await ctx.http.get('/api/v1/orders').set(H()).query({ customerId: customer.id });
      expect(byCustomer.body.data).toHaveLength(1);
      const sorted = await ctx.http.get('/api/v1/orders').set(H()).query({ sortBy: 'total', sortOrder: 'desc' });
      expect(sorted.body.data[0].total).toBe('40000');
      const paged = await ctx.http.get('/api/v1/orders').set(H()).query({ page: 1, perPage: 1 });
      expect(paged.body.meta).toMatchObject({ page: 1, perPage: 1, total: 2, totalPages: 2 });

      const ship = await ctx.http.patch(`/api/v1/orders/${a.id}/shipping`).set(H()).send({ trackingCode: 'IR123456', shippingMethod: 'Tipax', notes: 'Call before delivery' });
      expect(ship.status).toBe(200);
      expect(ship.body.data).toMatchObject({ trackingCode: 'IR123456', shippingMethod: 'Tipax', notes: 'Call before delivery' });

      // Customer stats are kept in sync.
      const cust = await ctx.http.get(`/api/v1/customers/${customer.id}`).set(H());
      expect(cust.body.data).toMatchObject({ orderCount: 1, totalSpent: '20000' });
      expect(cust.body.data.recentOrders).toHaveLength(1);
    });

    it('validates customer phone uniqueness and normalization', async () => {
      const first = await ctx.http.post('/api/v1/customers').set(H()).send({ name: 'Sara', phone: '۰۹۱۲ ۱۱۱ ۲۲۳۳' });
      expect(first.status).toBe(201);
      expect(first.body.data.phone).toBe('09121112233');
      const dup = await ctx.http.post('/api/v1/customers').set(H()).send({ name: 'Other', phone: '+989121112233' });
      expect(dup.status).toBe(409);
      expect(dup.body.error.code).toBe('PHONE_TAKEN');
      expect((await ctx.http.post('/api/v1/customers').set(H()).send({ name: 'Bad', phone: 'abc' })).status).toBe(400);
      expect((await ctx.http.post('/api/v1/customers').set(H()).send({ name: 'Bad', email: 'not-an-email' })).status).toBe(422);
    });
  });

  describe('dashboard, analytics & audit', () => {
    it('returns real aggregated dashboard and analytics data for the selected range', async () => {
      const p = await createProduct(ctx, owner.accessToken, org.id, { price: 100000, stock: 20, lowStockThreshold: 25 });
      const p2 = await createProduct(ctx, owner.accessToken, org.id, { price: 50000, stock: 2, lowStockThreshold: 5 });
      const c1 = (await ctx.http.post('/api/v1/customers').set(H()).send({ name: 'C1', phone: '09120000001' })).body.data;
      const c2 = (await ctx.http.post('/api/v1/customers').set(H()).send({ name: 'C2', phone: '09120000002' })).body.data;
      const o1 = (await ctx.http.post('/api/v1/orders').set(H()).send({ customerId: c1.id, items: [{ productId: p.id, quantity: 2 }], confirm: true })).body.data;
      await ctx.http.post('/api/v1/orders').set(H()).send({ customerId: c2.id, items: [{ productId: p2.id, quantity: 1 }], confirm: true });
      const o3 = (await ctx.http.post('/api/v1/orders').set(H()).send({ customerId: c1.id, items: [{ productId: p.id, quantity: 1 }], confirm: true })).body.data;
      await ctx.http.patch(`/api/v1/orders/${o3.id}/status`).set(H()).send({ status: 'CANCELLED' });
      await ctx.http.post(`/api/v1/orders/${o1.id}/payments`).set(H()).send({ amount: 200000, method: 'ONLINE' });

      const dash = await ctx.http.get('/api/v1/dashboard').set(H());
      expect(dash.status).toBe(200);
      // Revenue counts CONFIRMED..DELIVERED only: o1 (200000) + o2 (50000); the cancelled o3 is excluded.
      expect(dash.body.data.kpis.revenue.value).toBe('250000');
      expect(dash.body.data.kpis.orders.value).toBe(3);
      expect(dash.body.data.kpis.products.value).toBe(2);
      expect(dash.body.data.kpis.products.lowStock).toBe(2); // p stock 17<=25, p2 stock 1<=5
      expect(dash.body.data.kpis.customers.value).toBe(2);
      expect(dash.body.data.revenueSeries.length).toBe(30);
      expect(dash.body.data.revenueSeries.reduce((s: number, d: { revenue: string }) => s + Number(d.revenue), 0)).toBe(250000);
      const statuses = Object.fromEntries(dash.body.data.statusDistribution.map((s: { status: string; count: number }) => [s.status, s.count]));
      expect(statuses).toEqual({ CONFIRMED: 2, CANCELLED: 1 });
      expect(dash.body.data.recentOrders).toHaveLength(3);
      expect(dash.body.data.recentActivity.length).toBeGreaterThan(0);

      // A range in the past has zero data (proves the filter is applied, not hard-coded).
      const past = await ctx.http.get('/api/v1/dashboard').set(H()).query({ from: '2020-01-01', to: '2020-01-31' });
      expect(past.body.data.kpis.revenue.value).toBe('0');
      expect(past.body.data.kpis.orders.value).toBe(0);
      expect((await ctx.http.get('/api/v1/dashboard').set(H()).query({ from: '2025-01-01', to: '2026-01-01' })).status).toBe(200);
      expect((await ctx.http.get('/api/v1/dashboard').set(H()).query({ from: '2026-01-01', to: '2025-01-01' })).status).toBe(400);

      const top = await ctx.http.get('/api/v1/analytics/products').set(H());
      expect(top.body.data[0]).toMatchObject({ name: p.name, units: 2, revenue: '200000' });
      const custStats = await ctx.http.get('/api/v1/analytics/customers').set(H());
      expect(custStats.body.data).toMatchObject({ totalCustomers: 2, activeCustomers: 2, returningCustomers: 1 });
      const inv = await ctx.http.get('/api/v1/analytics/inventory').set(H());
      expect(inv.body.data).toMatchObject({ totalProducts: 2, lowStockCount: 2, inventoryValue: String(18 * 100000 + 1 * 50000) }); // p: 20 - 2 (o1) - 1 (o3, restored on cancel) = 18; p2: 2 - 1 = 1
      const rev = await ctx.http.get('/api/v1/analytics/revenue').set(H()).query({ granularity: 'day' });
      expect(rev.body.data.length).toBeGreaterThan(0);
      const ch = await ctx.http.get('/api/v1/analytics/channels').set(H());
      expect(ch.body.data).toEqual([{ source: 'MANUAL', orders: 3, paidOrders: 2, total: '250000' }]);
    });

    it('records audit logs for sensitive operations and filters them', async () => {
      const p = await createProduct(ctx, owner.accessToken, org.id);
      await ctx.http.patch(`/api/v1/products/${p.id}`).set(H()).send({ price: 1234 });
      await ctx.http.delete(`/api/v1/products/${p.id}`).set(H());
      const logs = await ctx.http.get('/api/v1/audit-logs').set(H()).query({ action: 'product.' });
      expect(logs.status).toBe(200);
      const actions = logs.body.data.map((l: { action: string }) => l.action);
      expect(actions).toEqual(expect.arrayContaining(['product.created', 'product.updated', 'product.deleted']));
      expect(logs.body.data[0]).toMatchObject({ actorEmail: owner.email });
      expect(logs.body.data[0].ip).toBeTruthy();
      // Secrets never appear in audit metadata.
      const all = JSON.stringify(logs.body.data);
      expect(all).not.toContain(owner.accessToken);
      expect(all).not.toContain('password');
    });

    it('manages organization settings with validation', async () => {
      const get = await ctx.http.get('/api/v1/settings').set(H());
      expect(get.status).toBe(200);
      expect(get.body.data).toMatchObject({ currency: 'IRT', locale: 'fa', orderPrefix: 'RSN' });
      const upd = await ctx.http.patch('/api/v1/settings').set(H()).send({ lowStockThreshold: 8, orderPrefix: 'ABC', notifyOnLowStock: false });
      expect(upd.status).toBe(200);
      expect(upd.body.data).toMatchObject({ lowStockThreshold: 8, orderPrefix: 'ABC', notifyOnLowStock: false });
      expect((await ctx.http.patch('/api/v1/settings').set(H()).send({ orderPrefix: 'bad prefix!' })).status).toBe(422);
      expect((await ctx.http.patch('/api/v1/settings').set(H()).send({ currency: 'XYZ' })).status).toBe(422);
    });
  });
});
