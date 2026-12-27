/**
 * Idempotent seed:
 *  - Roles + permissions (always)
 *  - Demo organization with users, catalog, customers and orders (only when SEED_DEMO=true)
 */
import { PrismaClient, RoleName } from '@prisma/client';
import * as argon2 from 'argon2';
import { PERMISSION_DEFINITIONS, ROLE_DESCRIPTIONS, ROLE_NAMES, ROLE_PERMISSIONS } from '../src/permissions';

const prisma = new PrismaClient();

async function seedRolesAndPermissions() {
  for (const def of PERMISSION_DEFINITIONS) {
    await prisma.permission.upsert({
      where: { key: def.key },
      create: { key: def.key, group: def.group, description: def.description },
      update: { group: def.group, description: def.description },
    });
  }
  for (const name of ROLE_NAMES) {
    const role = await prisma.role.upsert({
      where: { name: name as RoleName },
      create: { name: name as RoleName, description: ROLE_DESCRIPTIONS[name], isSystem: true },
      update: { description: ROLE_DESCRIPTIONS[name], isSystem: true },
    });
    const permissions = await prisma.permission.findMany({
      where: { key: { in: ROLE_PERMISSIONS[name] as string[] } },
      select: { id: true },
    });
    // Sync the role's permissions to match the matrix exactly.
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
      skipDuplicates: true,
    });
  }
  console.log(`✓ Seeded ${PERMISSION_DEFINITIONS.length} permissions and ${ROLE_NAMES.length} roles`);
}

async function seedDemo() {
  const passwordHash = await argon2.hash('Demo@12345', { type: argon2.argon2id });
  const ownerRole = await prisma.role.findUniqueOrThrow({ where: { name: 'OWNER' } });

  const owner = await prisma.user.upsert({
    where: { email: 'demo@rasana.app' },
    create: {
      email: 'demo@rasana.app',
      name: 'سارا محمدی',
      passwordHash,
      emailVerifiedAt: new Date(),
    },
    update: {},
  });

  let org = await prisma.organization.findUnique({ where: { slug: 'demo-store' } });
  if (!org) {
    org = await prisma.organization.create({
      data: {
        name: 'فروشگاه نمونه رسانا',
        slug: 'demo-store',
        description: 'Organization created by the demo seed',
        members: { create: { userId: owner.id, roleId: ownerRole.id } },
      },
    });
  }

  const existingProducts = await prisma.product.count({ where: { organizationId: org.id } });
  if (existingProducts > 0) {
    console.log('✓ Demo data already present — skipping');
    return;
  }

  const categories = await Promise.all(
    ['پوشاک', 'لوازم خانه', 'دیجیتال', 'زیبایی و سلامت'].map((name, i) =>
      prisma.category.create({
        data: { organizationId: org.id, name, slug: `cat-${i + 1}`, sortOrder: i },
      }),
    ),
  );

  const productSeeds = [
    { name: 'تیشرت نخی مردانه', sku: 'TSH-001', price: 450000, stock: 120, cat: 0 },
    { name: 'هودی زنانه اورسایز', sku: 'HOD-002', price: 890000, stock: 64, cat: 0 },
    { name: 'شمع معطر وانیل', sku: 'CND-003', price: 180000, stock: 300, cat: 1 },
    { name: 'ست فنجان سرامیکی', sku: 'MUG-004', price: 520000, stock: 42, cat: 1 },
    { name: 'هدفون بیسیم', sku: 'HDP-005', price: 2450000, stock: 18, cat: 2 },
    { name: 'پاوربانک ۲۰۰۰۰', sku: 'PWB-006', price: 1350000, stock: 7, cat: 2 },
    { name: 'کرم مرطوبکننده', sku: 'CRM-007', price: 320000, stock: 95, cat: 3 },
    { name: 'سرم ویتامین C', sku: 'SRM-008', price: 610000, stock: 4, cat: 3 },
  ];

  const products = [];
  for (const p of productSeeds) {
    const product = await prisma.product.create({
      data: {
        organizationId: org.id,
        categoryId: categories[p.cat].id,
        name: p.name,
        sku: p.sku,
        shortDescription: `${p.name} — کیفیت تضمینی`,
        description: `<p>${p.name} با متریال درجه یک و ارسال سریع.</p>`,
        price: BigInt(p.price),
        stock: p.stock,
        status: 'ACTIVE',
        weight: 500,
        createdById: owner.id,
        inventoryTransactions: {
          create: {
            organizationId: org.id,
            type: 'INITIAL',
            quantity: p.stock,
            balanceAfter: p.stock,
            reason: 'Initial stock',
            createdById: owner.id,
          },
        },
      },
    });
    products.push(product);
  }

  const customerSeeds = [
    { name: 'علی رضایی', phone: '09120000001', city: 'تهران' },
    { name: 'مریم احمدی', phone: '09120000002', city: 'اصفهان' },
    { name: 'حسین کریمی', phone: '09120000003', city: 'شیراز' },
    { name: 'زهرا موسوی', phone: '09120000004', city: 'مشهد' },
    { name: 'رضا نوری', phone: '09120000005', city: 'تبریز' },
  ];
  const customers = [];
  for (const c of customerSeeds) {
    customers.push(
      await prisma.customer.create({
        data: { organizationId: org.id, name: c.name, phone: c.phone, city: c.city, province: c.city },
      }),
    );
  }

  const statuses = ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'DELIVERED', 'DELIVERED', 'CANCELLED'] as const;
  const now = Date.now();
  for (let i = 0; i < 28; i++) {
    const customer = customers[i % customers.length];
    const status = statuses[i % statuses.length];
    const placedAt = new Date(now - i * 1.6 * 24 * 3600 * 1000);
    const itemsCount = 1 + (i % 3);
    const items = [];
    for (let j = 0; j < itemsCount; j++) {
      const product = products[(i * 3 + j) % products.length];
      const quantity = 1 + ((i + j) % 3);
      items.push({
        organizationId: org.id,
        productId: product.id,
        name: product.name,
        sku: product.sku,
        unitPrice: product.price,
        quantity,
        total: product.price * BigInt(quantity),
      });
    }
    const subtotal = items.reduce((s, it) => s + it.total, 0n);
    const shipping = 60000n;
    const total = subtotal + shipping;
    const paymentStatus = status === 'DELIVERED' ? 'PAID' : status === 'CANCELLED' ? 'UNPAID' : i % 2 === 0 ? 'PAID' : 'UNPAID';
    const order = await prisma.order.create({
      data: {
        organizationId: org.id,
        orderNumber: `RSN-${String(10000 + i)}`,
        customerId: customer.id,
        status,
        paymentStatus,
        source: 'MANUAL',
        subtotal,
        shippingTotal: shipping,
        total,
        amountPaid: paymentStatus === 'PAID' ? total : 0n,
        shippingMethod: 'پست پیشتاز',
        shippingCity: customer.city,
        shippingAddress: { name: customer.name, phone: customer.phone, city: customer.city, address: 'خیابان نمونه، پلاک ۱۲' },
        placedAt,
        confirmedAt: status !== 'PENDING' && status !== 'CANCELLED' ? placedAt : null,
        shippedAt: status === 'SHIPPED' || status === 'DELIVERED' ? placedAt : null,
        deliveredAt: status === 'DELIVERED' ? placedAt : null,
        cancelledAt: status === 'CANCELLED' ? placedAt : null,
        createdById: owner.id,
        items: { create: items },
        statusHistory: {
          create: { organizationId: org.id, toStatus: status, note: 'Seeded order', changedById: owner.id },
        },
      },
    });
    if (paymentStatus === 'PAID') {
      await prisma.payment.create({
        data: { organizationId: org.id, orderId: order.id, amount: total, method: 'ONLINE', status: 'PAID', paidAt: placedAt },
      });
    }
    if (status !== 'CANCELLED') {
      await prisma.customer.update({
        where: { id: customer.id },
        data: { totalSpent: { increment: total }, orderCount: { increment: 1 }, lastOrderAt: placedAt },
      });
    }
  }

  await prisma.notification.createMany({
    data: [
      { organizationId: org.id, type: 'SYSTEM', title: 'به رسانا خوش آمدید', body: 'دادههای نمونه برای مشاهده داشبورد بارگذاری شد.' },
      { organizationId: org.id, type: 'ORDER_CREATED', title: 'سفارش جدید', body: 'سفارش RSN-10000 ثبت شد.' },
    ],
  });

  console.log('✓ Demo organization seeded: demo@rasana.app / Demo@12345');
}

async function main() {
  await seedRolesAndPermissions();
  if (process.env.SEED_DEMO === 'true') await seedDemo();
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
