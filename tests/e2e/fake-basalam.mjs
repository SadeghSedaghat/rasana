/**
 * Local stand-in for the Basalam Open API used ONLY by the browser E2E integration-flow test.
 * Implements the documented wire protocol (SSO consent redirect, /oauth/token, /v1/users/me,
 * /v1/vendors/{id}/products, /v1/vendor-parcels, /v1/categories) so the real UI → real API →
 * real BasalamAdapter → (fake) Basalam round trip can be exercised without production credentials.
 *
 *   node tests/e2e/fake-basalam.mjs [port]
 */
import http from 'node:http';

const port = Number(process.argv[2] ?? 4999);
const state = { createdProducts: [], patched: [], prepared: [], posted: [] };
const products = [
  { id: 101, category_id: 101, title: 'کوله پشتی کوهنوردی', price: 1250000, primary_price: 1250000, photo: { id: 1, original: 'https://placehold.co/120x120/18181B/FAFAFA.png?text=Bag', xs: '', sm: '', md: '', lg: '' }, status: { name: 'در دسترس', value: 2976 }, inventory: 8, preparation_day: 2, published: true, net_weight: 600, packaged_weight: 700, variant: [], sku: 'E2E-BAG-1', is_wholesale: false },
  { id: 102, category_id: 101, title: 'قمقمه استیل', price: 480000, primary_price: 480000, photo: null, status: { name: 'در دسترس', value: 2976 }, inventory: 20, preparation_day: 1, published: true, net_weight: 300, packaged_weight: 350, variant: [], sku: 'E2E-BTL-2', is_wholesale: false },
];
const parcels = [
  { id: 5001, total_items_price: 1250000, created_at: '2026-12-10T09:00:00Z', updated_at: '2026-12-10T09:00:00Z', weight: 600, estimate_send_at: '2026-12-12T09:00:00Z', vendor: { id: 555, identifier: 'e2e-store', title: 'غرفه آزمایشی', city: { id: 1, title: 'تهران' }, owner: { id: 42, hash_id: 'h', name: 'E2E' } }, order: { id: 95001, paid_at: '2026-12-10T09:05:00Z', created_at: '2026-12-10T09:00:00Z', customer: { recipient: { name: 'رضا خریدار', mobile: '09120000077', postal_code: '1234567890', postal_address: 'خیابان آزادی', house_number: '10', house_unit: '2' }, city: { id: 1, title: 'تهران' }, user: { id: 8001, hash_id: 'u8001', name: 'رضا خریدار' } } }, status: { id: 3739, title: 'جدید' }, shipping_method: { current: { id: 4040, title: 'تیپاکس' }, default: { id: 4040, title: 'تیپاکس' } }, items: [{ id: 50011, title: 'کوله پشتی کوهنوردی', quantity: 1, weight: 600, price: 1250000, product: { id: 101, name: 'کوله پشتی کوهنوردی', category_id: 101, photos: [] }, variation: null }], post_receipt: null },
];

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
    const bearer = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    if (url.pathname === '/health') return send(res, 200, { ok: true });
    // Consent page: immediately "approves" and redirects back with code + state.
    if (url.pathname === '/accounts/sso' && req.method === 'GET') {
      const redirect = new URL(url.searchParams.get('redirect_uri'));
      redirect.searchParams.set('code', 'e2e-auth-code');
      redirect.searchParams.set('state', url.searchParams.get('state') ?? '');
      res.writeHead(302, { Location: redirect.toString() });
      return res.end();
    }
    if (url.pathname === '/oauth/token' && req.method === 'POST') {
      const body = JSON.parse(raw || '{}');
      if (body.grant_type === 'authorization_code' && body.code === 'e2e-auth-code' && body.client_id === 'e2e-client' && body.client_secret === 'e2e-secret') {
        return send(res, 200, { token_type: 'Bearer', access_token: 'e2e-oauth-access-token', expires_in: 31622400, refresh_token: 'e2e-refresh-token' });
      }
      return send(res, 400, { error: 'invalid_grant' });
    }
    if (bearer !== 'e2e-oauth-access-token' && bearer !== 'e2e-pat-token-0123456789') return send(res, 401, { detail: 'Unauthorized' });
    if (url.pathname === '/whoami') return send(res, 200, { id: '42', name: 'کاربر آزمایشی', hash_id: 'h', client: { id: 'e2e-client', name: 'Rasana' } });
    if (url.pathname === '/v1/users/me') return send(res, 200, { id: 42, hash_id: 'h', username: 'e2e', name: 'کاربر آزمایشی', vendor: { id: 555, identifier: 'e2e-store', title: 'غرفه آزمایشی' } });
    if (url.pathname === '/v1/categories') return send(res, 200, { data: [{ id: 100, title: 'لوازم سفر', children: [{ id: 101, title: 'کوله و کیف', children: [] }] }] });
    if (url.pathname === '/v1/vendors/555/products' && req.method === 'GET') {
      const page = Number(url.searchParams.get('page') ?? 1); const perPage = Number(url.searchParams.get('per_page') ?? 10);
      const slice = products.slice((page - 1) * perPage, page * perPage);
      return send(res, 200, { data: slice, total_count: products.length, result_count: slice.length, total_page: Math.ceil(products.length / perPage), page, per_page: perPage });
    }
    if (url.pathname === '/v1/vendors/555/products' && req.method === 'POST') {
      const body = JSON.parse(raw || '{}'); state.createdProducts.push(body);
      return send(res, 200, { id: 990001, title: body.name, price: body.primary_price, inventory: body.stock, status: { name: 'منتشر شده', value: body.status }, sku: body.sku, photo: null, published: true, category_id: body.category_id, variant: null });
    }
    if (/^\/v1\/products\/\d+$/.test(url.pathname) && req.method === 'PATCH') { state.patched.push({ id: url.pathname.split('/').pop(), body: JSON.parse(raw || '{}') }); return send(res, 200, { id: 101, title: 'x', price: 1, inventory: 1, status: { name: 'ok', value: 2976 }, sku: 'x', photo: null, published: true, category_id: 101, variant: null }); }
    if (url.pathname === '/v1/vendor-parcels' && req.method === 'GET') return send(res, 200, { data: parcels, next_cursor: null, previous_cursor: null });
    if (/^\/v1\/vendor-parcels\/\d+\/set-preparation$/.test(url.pathname)) { state.prepared.push(url.pathname.split('/')[3]); return send(res, 200, { result: true }); }
    if (/^\/v1\/vendor-parcels\/\d+\/set-posted$/.test(url.pathname)) { state.posted.push({ id: url.pathname.split('/')[3], body: JSON.parse(raw || '{}') }); return send(res, 200, { result: true }); }
    return send(res, 404, { detail: 'Not Found' });
  });
});

server.listen(port, '127.0.0.1', () => console.log(`fake-basalam listening on http://127.0.0.1:${port}`));
