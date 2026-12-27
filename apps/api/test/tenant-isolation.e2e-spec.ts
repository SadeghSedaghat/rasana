import { addMemberWithRole, auth, createOrg, createProduct, createTestApp, registerUser, resetDatabase, TestContext, uniqueEmail } from './test-app';

describe('Multi-tenancy & RBAC (e2e)', () => {
  let ctx: TestContext;
  let orgA: { id: string };
  let orgB: { id: string };
  let alice: Awaited<ReturnType<typeof registerUser>>;
  let bob: Awaited<ReturnType<typeof registerUser>>;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(ctx.prisma);
    alice = await registerUser(ctx, uniqueEmail('alice'));
    bob = await registerUser(ctx, uniqueEmail('bob'));
    orgA = await createOrg(ctx, alice.accessToken, 'Alpha Co');
    orgB = await createOrg(ctx, bob.accessToken, 'Beta Co');
  });

  afterAll(async () => {
    await ctx.app.close();
  });

  describe('cross-tenant access attempts', () => {
    it('denies Organization A members access to Organization B via header (BOLA)', async () => {
      const res = await ctx.http.get('/api/v1/products').set(auth(alice.accessToken, orgB.id));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('ORG_ACCESS_DENIED');
    });

    it('never returns another tenant’s resources by ID (IDOR): product, order, customer, category', async () => {
      const product = await createProduct(ctx, bob.accessToken, orgB.id);
      const customerRes = await ctx.http.post('/api/v1/customers').set(auth(bob.accessToken, orgB.id)).send({ name: 'Bob Customer', phone: '09121112233' });
      expect(customerRes.status).toBe(201);
      const orderRes = await ctx.http.post('/api/v1/orders').set(auth(bob.accessToken, orgB.id)).send({ customerId: customerRes.body.data.id, items: [{ productId: product.id, quantity: 1 }] });
      expect(orderRes.status).toBe(201);
      const catRes = await ctx.http.post('/api/v1/categories').set(auth(bob.accessToken, orgB.id)).send({ name: 'Bob Cat' });
      expect(catRes.status).toBe(201);

      const h = auth(alice.accessToken, orgA.id);
      expect((await ctx.http.get(`/api/v1/products/${product.id}`).set(h)).status).toBe(404);
      expect((await ctx.http.patch(`/api/v1/products/${product.id}`).set(h).send({ name: 'Hacked' })).status).toBe(404);
      expect((await ctx.http.delete(`/api/v1/products/${product.id}`).set(h)).status).toBe(404);
      expect((await ctx.http.post(`/api/v1/products/${product.id}/inventory/adjust`).set(h).send({ quantity: -5 })).status).toBe(404);
      expect((await ctx.http.get(`/api/v1/products/${product.id}/inventory`).set(h)).status).toBe(404);
      expect((await ctx.http.get(`/api/v1/orders/${orderRes.body.data.id}`).set(h)).status).toBe(404);
      expect((await ctx.http.patch(`/api/v1/orders/${orderRes.body.data.id}/status`).set(h).send({ status: 'CONFIRMED' })).status).toBe(404);
      expect((await ctx.http.post(`/api/v1/orders/${orderRes.body.data.id}/payments`).set(h).send({ amount: 1000, method: 'ONLINE' })).status).toBe(404);
      expect((await ctx.http.get(`/api/v1/customers/${customerRes.body.data.id}`).set(h)).status).toBe(404);
      expect((await ctx.http.delete(`/api/v1/customers/${customerRes.body.data.id}`).set(h)).status).toBe(404);
      expect((await ctx.http.patch(`/api/v1/categories/${catRes.body.data.id}`).set(h).send({ name: 'Hacked' })).status).toBe(404);
      expect((await ctx.http.delete(`/api/v1/categories/${catRes.body.data.id}`).set(h)).status).toBe(404);

      // The victim's data is untouched.
      const still = await ctx.http.get(`/api/v1/products/${product.id}`).set(auth(bob.accessToken, orgB.id));
      expect(still.status).toBe(200);
      expect(still.body.data.name).toBe(product.name);
    });

    it('ignores foreign IDs supplied in list filters and creation payloads', async () => {
      const product = await createProduct(ctx, bob.accessToken, orgB.id);
      const bobCustomer = await ctx.http.post('/api/v1/customers').set(auth(bob.accessToken, orgB.id)).send({ name: 'Bob C', phone: '09120001122' });
      // Filtering by another tenant's customer returns nothing.
      const list = await ctx.http.get('/api/v1/orders').set(auth(alice.accessToken, orgA.id)).query({ customerId: bobCustomer.body.data.id });
      expect(list.status).toBe(200);
      expect(list.body.data).toHaveLength(0);
      // Creating a manual order that references another tenant's product is rejected.
      const order = await ctx.http.post('/api/v1/orders').set(auth(alice.accessToken, orgA.id)).send({ items: [{ productId: product.id, quantity: 1 }] });
      expect(order.status).toBe(400);
      expect(order.body.error.code).toBe('INVALID_PRODUCT');
      // Assigning a product to another tenant's category is rejected.
      const catRes = await ctx.http.post('/api/v1/categories').set(auth(bob.accessToken, orgB.id)).send({ name: 'Bob Cat' });
      const badProduct = await ctx.http.post('/api/v1/products').set(auth(alice.accessToken, orgA.id)).send({ name: 'Product X', sku: 'X-1', price: 1000, categoryId: catRes.body.data.id });
      expect(badProduct.status).toBe(400);
      expect(badProduct.body.error.code).toBe('INVALID_CATEGORY');
      // Bulk operation with a mix of own + foreign IDs only affects own rows.
      const own = await createProduct(ctx, alice.accessToken, orgA.id);
      const bulk = await ctx.http.post('/api/v1/products/bulk').set(auth(alice.accessToken, orgA.id)).send({ ids: [own.id, product.id], action: 'archive' });
      expect(bulk.status).toBe(200);
      expect(bulk.body.data).toEqual({ affected: 1, notFound: 1 });
      const foreign = await ctx.prisma.product.findUniqueOrThrow({ where: { id: product.id } });
      expect(foreign.status).toBe('ACTIVE');
    });

    it('rejects malformed organization headers and unknown organizations', async () => {
      const bad = await ctx.http.get('/api/v1/products').set(auth(alice.accessToken, 'not-a-uuid'));
      expect(bad.status).toBe(403);
      const unknown = await ctx.http.get('/api/v1/products').set(auth(alice.accessToken, '00000000-0000-4000-8000-000000000000'));
      expect(unknown.status).toBe(403);
    });

    it('requires an organization context for tenant-scoped endpoints', async () => {
      const res = await ctx.http.get('/api/v1/products').set('Authorization', `Bearer ${alice.accessToken}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('ORGANIZATION_REQUIRED');
    });

    it('hides organizations the user is not a member of and isolates analytics/audit/dashboard', async () => {
      await createProduct(ctx, bob.accessToken, orgB.id);
      const orgs = await ctx.http.get('/api/v1/organizations').set('Authorization', `Bearer ${alice.accessToken}`);
      expect(orgs.body.data.map((o: { id: string }) => o.id)).toEqual([orgA.id]);
      const dash = await ctx.http.get('/api/v1/dashboard').set(auth(alice.accessToken, orgA.id));
      expect(dash.status).toBe(200);
      expect(dash.body.data.kpis.products.value).toBe(0);
      // Audit logs of org A contain only org A's events (the organization.created entry), never org B's.
      const audit = await ctx.http.get('/api/v1/audit-logs').set(auth(alice.accessToken, orgA.id));
      expect(audit.status).toBe(200);
      expect(audit.body.data.every((e: { entityType: string | null; entityId: string | null }) => e.entityId !== orgB.id)).toBe(true);
      const auditB = await ctx.http.get('/api/v1/audit-logs').set(auth(bob.accessToken, orgB.id));
      expect(auditB.body.data.some((e: { entityId: string | null }) => e.entityId === orgB.id)).toBe(true);
      expect(auditB.body.data.some((e: { entityId: string | null }) => e.entityId === orgA.id)).toBe(false);
    });
  });

  describe('role-based access control', () => {
    it('enforces permissions per role on the backend', async () => {
      const viewer = await addMemberWithRole(ctx, ctx.prisma, orgA.id, uniqueEmail('viewer'), 'VIEWER');
      const operator = await addMemberWithRole(ctx, ctx.prisma, orgA.id, uniqueEmail('operator'), 'OPERATOR');
      const manager = await addMemberWithRole(ctx, ctx.prisma, orgA.id, uniqueEmail('manager'), 'MANAGER');

      const productBody = (sku: string) => ({ name: 'RBAC Product', sku, price: 50000, stock: 5, status: 'ACTIVE' });

      // VIEWER: read-only
      expect((await ctx.http.get('/api/v1/products').set(auth(viewer.accessToken, orgA.id))).status).toBe(200);
      expect((await ctx.http.post('/api/v1/products').set(auth(viewer.accessToken, orgA.id)).send(productBody('V-1'))).status).toBe(403);
      expect((await ctx.http.post('/api/v1/customers').set(auth(viewer.accessToken, orgA.id)).send({ name: 'Nope' })).status).toBe(403);
      expect((await ctx.http.get('/api/v1/audit-logs').set(auth(viewer.accessToken, orgA.id))).status).toBe(403);
      expect((await ctx.http.post('/api/v1/members/invitations').set(auth(viewer.accessToken, orgA.id)).send({ email: 'x@example.test', role: 'VIEWER' })).status).toBe(403);

      // OPERATOR: create/update products & orders, cannot delete products, cannot manage integrations or cancel orders
      const created = await ctx.http.post('/api/v1/products').set(auth(operator.accessToken, orgA.id)).send(productBody('O-1'));
      expect(created.status).toBe(201);
      expect((await ctx.http.delete(`/api/v1/products/${created.body.data.id}`).set(auth(operator.accessToken, orgA.id))).status).toBe(403);
      expect((await ctx.http.post('/api/v1/products/bulk').set(auth(operator.accessToken, orgA.id)).send({ ids: [created.body.data.id], action: 'delete' })).status).toBe(403);
      expect((await ctx.http.post('/api/v1/integrations/basalam/connect-token').set(auth(operator.accessToken, orgA.id)).send({ token: 'x'.repeat(30) })).status).toBe(403);
      const order = await ctx.http.post('/api/v1/orders').set(auth(operator.accessToken, orgA.id)).send({ items: [{ productId: created.body.data.id, quantity: 1 }] });
      expect(order.status).toBe(201);
      expect((await ctx.http.patch(`/api/v1/orders/${order.body.data.id}/status`).set(auth(operator.accessToken, orgA.id)).send({ status: 'CONFIRMED' })).status).toBe(200);
      const cancel = await ctx.http.patch(`/api/v1/orders/${order.body.data.id}/status`).set(auth(operator.accessToken, orgA.id)).send({ status: 'CANCELLED' });
      expect(cancel.status).toBe(403);
      expect(cancel.body.error.code).toBe('INSUFFICIENT_PERMISSIONS');

      // MANAGER: can delete products, cancel orders, invite, manage integrations
      expect((await ctx.http.delete(`/api/v1/products/${created.body.data.id}`).set(auth(manager.accessToken, orgA.id))).status).toBe(200);
      expect((await ctx.http.post('/api/v1/members/invitations').set(auth(manager.accessToken, orgA.id)).send({ email: 'newbie@example.test', role: 'VIEWER' })).status).toBe(201);
      expect((await ctx.http.patch('/api/v1/settings').set(auth(manager.accessToken, orgA.id)).send({ lowStockThreshold: 3 })).status).toBe(403);
    });

    it('prevents privilege escalation through invitations and member updates', async () => {
      const manager = await addMemberWithRole(ctx, ctx.prisma, orgA.id, uniqueEmail('mgr'), 'MANAGER');
      const admin = await addMemberWithRole(ctx, ctx.prisma, orgA.id, uniqueEmail('adm'), 'ADMIN');
      // MANAGER cannot invite an ADMIN (higher role).
      const esc = await ctx.http.post('/api/v1/members/invitations').set(auth(manager.accessToken, orgA.id)).send({ email: 'boss@example.test', role: 'ADMIN' });
      expect(esc.status).toBe(403);
      expect(esc.body.error.code).toBe('PRIVILEGE_ESCALATION');
      // An ADMIN cannot promote themselves or anyone to OWNER via PATCH.
      const members = await ctx.http.get('/api/v1/members').set(auth(admin.accessToken, orgA.id));
      const adminRow = members.body.data.find((m: { email: string }) => m.email === admin.email);
      const self = await ctx.http.patch(`/api/v1/members/${adminRow.id}`).set(auth(admin.accessToken, orgA.id)).send({ role: 'OWNER' });
      expect(self.status).toBe(422); // OWNER is not an assignable role
      const viewer = await addMemberWithRole(ctx, ctx.prisma, orgA.id, uniqueEmail('vic'), 'VIEWER');
      const viewerRow = (await ctx.http.get('/api/v1/members').set(auth(admin.accessToken, orgA.id))).body.data.find((m: { email: string }) => m.email === viewer.email);
      const escalate = await ctx.http.patch(`/api/v1/members/${viewerRow.id}`).set(auth(viewer.accessToken, orgA.id)).send({ role: 'ADMIN' });
      expect(escalate.status).toBe(403); // VIEWER lacks members:update entirely
      // The owner cannot be demoted or removed.
      const ownerRow = members.body.data.find((m: { role: string }) => m.role === 'OWNER');
      expect((await ctx.http.patch(`/api/v1/members/${ownerRow.id}`).set(auth(admin.accessToken, orgA.id)).send({ status: 'SUSPENDED' })).status).toBe(403);
      expect((await ctx.http.delete(`/api/v1/members/${ownerRow.id}`).set(auth(admin.accessToken, orgA.id))).status).toBe(403);
    });

    it('suspending or removing a member revokes their access to the organization immediately', async () => {
      const operator = await addMemberWithRole(ctx, ctx.prisma, orgA.id, uniqueEmail('op2'), 'OPERATOR');
      expect((await ctx.http.get('/api/v1/products').set(auth(operator.accessToken, orgA.id))).status).toBe(200);
      const row = (await ctx.http.get('/api/v1/members').set(auth(alice.accessToken, orgA.id))).body.data.find((m: { email: string }) => m.email === operator.email);
      const suspend = await ctx.http.patch(`/api/v1/members/${row.id}`).set(auth(alice.accessToken, orgA.id)).send({ status: 'SUSPENDED' });
      expect(suspend.status).toBe(200);
      expect((await ctx.http.get('/api/v1/products').set(auth(operator.accessToken, orgA.id))).status).toBe(403);
      await ctx.http.patch(`/api/v1/members/${row.id}`).set(auth(alice.accessToken, orgA.id)).send({ status: 'ACTIVE' });
      expect((await ctx.http.delete(`/api/v1/members/${row.id}`).set(auth(alice.accessToken, orgA.id))).status).toBe(200);
      expect((await ctx.http.get('/api/v1/products').set(auth(operator.accessToken, orgA.id))).status).toBe(403);
    });

    it('only the owner can delete the organization and must confirm its name', async () => {
      const admin = await addMemberWithRole(ctx, ctx.prisma, orgA.id, uniqueEmail('adm2'), 'ADMIN');
      expect((await ctx.http.delete('/api/v1/organizations/current').set(auth(admin.accessToken, orgA.id)).send({ confirmName: 'Alpha Co' })).status).toBe(403);
      expect((await ctx.http.delete('/api/v1/organizations/current').set(auth(alice.accessToken, orgA.id)).send({ confirmName: 'Wrong' })).status).toBe(400);
      expect((await ctx.http.delete('/api/v1/organizations/current').set(auth(alice.accessToken, orgA.id)).send({ confirmName: 'Alpha Co' })).status).toBe(200);
      expect((await ctx.http.get('/api/v1/products').set(auth(alice.accessToken, orgA.id))).status).toBe(403);
    });

    it('supports the invitation lifecycle and binds acceptance to the invited email', async () => {
      const inviteeEmail = uniqueEmail('invitee');
      const inv = await ctx.http.post('/api/v1/members/invitations').set(auth(alice.accessToken, orgA.id)).send({ email: inviteeEmail, role: 'OPERATOR' });
      expect(inv.status).toBe(201);
      const token = inv.body.data.invitationToken as string;
      expect(token).toBeTruthy();
      // Raw token is never stored — only its SHA-256 hash.
      const stored = await ctx.prisma.organizationInvitation.findFirstOrThrow({ where: { organizationId: orgA.id } });
      expect(stored.tokenHash).not.toBe(token);
      // A different user cannot accept the invitation.
      const wrong = await ctx.http.post('/api/v1/invitations/accept').set('Authorization', `Bearer ${bob.accessToken}`).send({ token });
      expect(wrong.status).toBe(403);
      expect(wrong.body.error.code).toBe('INVITATION_EMAIL_MISMATCH');
      const invitee = await registerUser(ctx, inviteeEmail);
      const ok = await ctx.http.post('/api/v1/invitations/accept').set('Authorization', `Bearer ${invitee.accessToken}`).send({ token });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ organizationId: orgA.id, role: 'OPERATOR' });
      // Token is single-use.
      expect((await ctx.http.post('/api/v1/invitations/accept').set('Authorization', `Bearer ${invitee.accessToken}`).send({ token })).status).toBe(400);
      // The invitee now sees org A and can operate within their role.
      expect((await ctx.http.get('/api/v1/products').set(auth(invitee.accessToken, orgA.id))).status).toBe(200);
    });

    it('a user can belong to multiple organizations and switch context with isolation between them', async () => {
      const invite = await ctx.http.post('/api/v1/members/invitations').set(auth(bob.accessToken, orgB.id)).send({ email: alice.email, role: 'VIEWER' });
      const accept = await ctx.http.post('/api/v1/invitations/accept').set('Authorization', `Bearer ${alice.accessToken}`).send({ token: invite.body.data.invitationToken });
      expect(accept.status).toBe(200);
      const orgs = await ctx.http.get('/api/v1/organizations').set('Authorization', `Bearer ${alice.accessToken}`);
      expect(orgs.body.data).toHaveLength(2);
      // In org A alice is OWNER (can create), in org B she is VIEWER (cannot).
      expect((await ctx.http.post('/api/v1/categories').set(auth(alice.accessToken, orgA.id)).send({ name: 'A cat' })).status).toBe(201);
      expect((await ctx.http.post('/api/v1/categories').set(auth(alice.accessToken, orgB.id)).send({ name: 'B cat' })).status).toBe(403);
    });
  });
});
