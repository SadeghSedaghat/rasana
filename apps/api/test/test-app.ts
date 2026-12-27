import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { appEnv, configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { testEnv } from './env';

export interface TestContext {
  app: INestApplication;
  prisma: PrismaService;
  http: ReturnType<typeof request>;
}

/** Boots the real AppModule with the full HTTP pipeline (guards, pipes, filters) against rasana_test. */
export async function createTestApp(overrides: Record<string, string> = {}): Promise<TestContext> {
  const env = testEnv(overrides);
  Object.assign(process.env, env);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, appEnv(app));
  await app.init();
  const prisma = app.get(PrismaService);
  return { app, prisma, http: request(app.getHttpServer()) };
}

export async function resetDatabase(prisma: PrismaService): Promise<void> {
  // Truncate everything except the seeded role/permission catalogue.
  const tables = ['AuditLog', 'Notification', 'SyncLog', 'SyncJob', 'OAuthState', 'IntegrationCredential', 'Integration', 'Payment', 'OrderStatusHistory', 'OrderItem', 'Order', 'InventoryTransaction', 'ProductVariant', 'ProductImage', 'Product', 'Category', 'Customer', 'OrganizationInvitation', 'OrganizationMember', 'Organization', 'RefreshToken', 'EmailVerificationToken', 'PasswordResetToken', 'User'];
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t}"`).join(', ')} CASCADE`);
}

let counter = 0;
export function uniqueEmail(prefix = 'user'): string {
  counter += 1;
  return `${prefix}.${Date.now()}.${counter}@example.test`;
}

export interface RegisteredUser {
  email: string;
  password: string;
  name: string;
  userId: string;
  accessToken: string;
  refreshCookie: string;
}

export const DEFAULT_PASSWORD = 'Str0ngPass!234';

export async function registerUser(ctx: TestContext, email = uniqueEmail()): Promise<RegisteredUser> {
  const res = await ctx.http.post('/api/v1/auth/register').set('X-Requested-With', 'rasana-web').send({ email, password: DEFAULT_PASSWORD, name: 'Test User' });
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  const login = await loginUser(ctx, email);
  return { email, password: DEFAULT_PASSWORD, name: 'Test User', userId: res.body.data.user.id, ...login };
}

export async function loginUser(ctx: TestContext, email: string, password = DEFAULT_PASSWORD): Promise<{ accessToken: string; refreshCookie: string }> {
  const res = await ctx.http.post('/api/v1/auth/login').set('X-Requested-With', 'rasana-web').send({ email, password });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  const cookies = (res.headers['set-cookie'] as unknown as string[]) ?? [];
  const refresh = cookies.find((c) => c.startsWith('rasana_refresh='));
  return { accessToken: res.body.data.accessToken, refreshCookie: refresh ? refresh.split(';')[0] : '' };
}

export async function createOrg(ctx: TestContext, accessToken: string, name = 'Test Org'): Promise<{ id: string; name: string }> {
  const res = await ctx.http.post('/api/v1/organizations').set('Authorization', `Bearer ${accessToken}`).send({ name });
  if (res.status !== 201) throw new Error(`create org failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}

export function auth(token: string, orgId?: string): Record<string, string> {
  const h: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (orgId) h['X-Organization-Id'] = orgId;
  return h;
}

export async function addMemberWithRole(ctx: TestContext, prisma: PrismaService, orgId: string, email: string, role: 'ADMIN' | 'MANAGER' | 'OPERATOR' | 'VIEWER'): Promise<RegisteredUser> {
  const user = await registerUser(ctx, email);
  const roleRow = await prisma.role.findUniqueOrThrow({ where: { name: role } });
  await prisma.organizationMember.create({ data: { organizationId: orgId, userId: user.userId, roleId: roleRow.id } });
  return user;
}

export async function createProduct(ctx: TestContext, token: string, orgId: string, body: Record<string, unknown> = {}) {
  const res = await ctx.http.post('/api/v1/products').set(auth(token, orgId)).send({ name: 'Test Product', sku: `SKU-${Date.now()}-${Math.floor(Math.random() * 1e6)}`, price: 100000, stock: 10, status: 'ACTIVE', ...body });
  if (res.status !== 201) throw new Error(`create product failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
}
