import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppException } from '../../common/utils/app-exception';

export interface DateRange {
  from: Date;
  to: Date;
  /** Previous period of equal length, for delta comparisons. */
  prevFrom: Date;
  prevTo: Date;
  days: number;
}

const MAX_RANGE_DAYS = 366;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** Date-only inputs are interpreted as whole days: from = start of day UTC, to = end of day UTC (inclusive). */
function parseBound(raw: string, edge: "start" | "end"): Date {
  return new Date(DATE_ONLY.test(raw) ? raw + (edge === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z") : raw);
}

export function parseRange(fromRaw?: string, toRaw?: string, now = new Date()): DateRange {
  const to = toRaw ? parseBound(toRaw, "end") : now;
  const from = fromRaw ? parseBound(fromRaw, "start") : new Date(to.getTime() - 29 * 24 * 3600 * 1000);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw AppException.badRequest('INVALID_DATE_RANGE', 'Invalid date range');
  if (from > to) throw AppException.badRequest('INVALID_DATE_RANGE', '`from` must be before `to`');
  const spanMs = to.getTime() - from.getTime();
  // Inclusive day count: a full-day range spans N days minus 1 ms and the rolling default spans 29 days → both yield 30.
  const days = Math.max(1, Math.floor(spanMs / (24 * 3600 * 1000)) + 1);
  if (days > MAX_RANGE_DAYS) throw AppException.badRequest('DATE_RANGE_TOO_LARGE', `Date range cannot exceed ${MAX_RANGE_DAYS} days`);
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - spanMs);
  return { from, to, prevFrom, prevTo, days };
}

const REVENUE_STATUSES = ['CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED'] as const;

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Operational dashboard: KPI totals with period-over-period deltas, revenue series,
   * order status distribution, recent transactions/activity, integration health.
   * Every number is computed in the database (aggregate / groupBy / SQL) — no in-memory scans.
   */
  async dashboard(organizationId: string, range: DateRange) {
    const { from, to, prevFrom, prevTo } = range;
    const orgId = organizationId;

    const [
      revenueCur,
      revenuePrev,
      ordersCur,
      ordersPrev,
      productsTotal,
      productsActive,
      lowStockCount,
      customersCur,
      customersPrev,
      statusGroups,
      paymentGroups,
      series,
      recentOrders,
      recentAudit,
      integrations,
      inventoryValue,
    ] = await Promise.all([
      this.prisma.order.aggregate({ where: { organizationId: orgId, placedAt: { gte: from, lte: to }, status: { in: [...REVENUE_STATUSES] } }, _sum: { total: true }, _count: { _all: true }, _avg: { total: true } }),
      this.prisma.order.aggregate({ where: { organizationId: orgId, placedAt: { gte: prevFrom, lte: prevTo }, status: { in: [...REVENUE_STATUSES] } }, _sum: { total: true }, _count: { _all: true }, _avg: { total: true } }),
      this.prisma.order.count({ where: { organizationId: orgId, placedAt: { gte: from, lte: to } } }),
      this.prisma.order.count({ where: { organizationId: orgId, placedAt: { gte: prevFrom, lte: prevTo } } }),
      this.prisma.product.count({ where: { organizationId: orgId, deletedAt: null } }),
      this.prisma.product.count({ where: { organizationId: orgId, deletedAt: null, status: 'ACTIVE' } }),
      this.prisma.$queryRaw<{ count: bigint }[]>`SELECT COUNT(*)::bigint AS count FROM "Product" WHERE "organizationId" = ${orgId}::uuid AND "deletedAt" IS NULL AND "stock" <= "lowStockThreshold"`,
      this.prisma.customer.count({ where: { organizationId: orgId, deletedAt: null, createdAt: { gte: from, lte: to } } }),
      this.prisma.customer.count({ where: { organizationId: orgId, deletedAt: null, createdAt: { gte: prevFrom, lte: prevTo } } }),
      this.prisma.order.groupBy({ by: ['status'], where: { organizationId: orgId, placedAt: { gte: from, lte: to } }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.order.groupBy({ by: ['paymentStatus'], where: { organizationId: orgId, placedAt: { gte: from, lte: to } }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.$queryRaw<{ day: Date; revenue: bigint; orders: bigint }[]>`
        SELECT date_trunc('day', "placedAt") AS day,
               COALESCE(SUM(CASE WHEN status IN ('CONFIRMED','PROCESSING','SHIPPED','DELIVERED') THEN total ELSE 0 END), 0)::bigint AS revenue,
               COUNT(*)::bigint AS orders
        FROM "Order"
        WHERE "organizationId" = ${orgId}::uuid AND "placedAt" >= ${from} AND "placedAt" <= ${to}
        GROUP BY 1 ORDER BY 1 ASC`,
      this.prisma.order.findMany({ where: { organizationId: orgId }, orderBy: { placedAt: 'desc' }, take: 8, select: { id: true, orderNumber: true, status: true, paymentStatus: true, total: true, placedAt: true, source: true, customer: { select: { name: true } } } }),
      this.prisma.auditLog.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, action: true, entityType: true, entityId: true, actorEmail: true, createdAt: true } }),
      this.prisma.integration.findMany({ where: { organizationId: orgId, deletedAt: null }, select: { id: true, provider: true, name: true, status: true, externalShopName: true, lastSyncAt: true, lastError: true, lastErrorAt: true } }),
      this.prisma.$queryRaw<{ value: bigint | null }[]>`SELECT COALESCE(SUM("price" * "stock"), 0)::bigint AS value FROM "Product" WHERE "organizationId" = ${orgId}::uuid AND "deletedAt" IS NULL`,
    ]);

    // Fill missing days with zeros so charts have a continuous axis.
    const seriesMap = new Map(series.map((r) => [r.day.toISOString().slice(0, 10), r]));
    const daily: { date: string; revenue: string; orders: number }[] = [];
    for (let d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())); d.getTime() <= to.getTime(); d.setUTCDate(d.getUTCDate() + 1)) {
      const key = d.toISOString().slice(0, 10);
      const row = seriesMap.get(key);
      daily.push({ date: key, revenue: (row?.revenue ?? 0n).toString(), orders: Number(row?.orders ?? 0n) });
    }

    const pendingOrders = await this.prisma.order.count({ where: { organizationId: orgId, status: 'PENDING' } });

    return {
      range: { from, to, prevFrom, prevTo, days: range.days },
      kpis: {
        revenue: { value: (revenueCur._sum.total ?? 0n).toString(), previous: (revenuePrev._sum.total ?? 0n).toString(), count: revenueCur._count._all },
        orders: { value: ordersCur, previous: ordersPrev },
        averageOrderValue: { value: revenueCur._avg.total ? Math.round(Number(revenueCur._avg.total)).toString() : '0', previous: revenuePrev._avg.total ? Math.round(Number(revenuePrev._avg.total)).toString() : '0' },
        products: { value: productsTotal, active: productsActive, lowStock: Number(lowStockCount[0]?.count ?? 0n) },
        customers: { value: customersCur, previous: customersPrev },
        pendingOrders,
        inventoryValue: (inventoryValue[0]?.value ?? 0n).toString(),
      },
      revenueSeries: daily,
      statusDistribution: statusGroups.map((g) => ({ status: g.status, count: g._count._all, total: (g._sum.total ?? 0n).toString() })),
      paymentDistribution: paymentGroups.map((g) => ({ status: g.paymentStatus, count: g._count._all, total: (g._sum.total ?? 0n).toString() })),
      recentOrders,
      recentActivity: recentAudit,
      integrations: integrations.map((i) => ({ id: i.id, provider: i.provider, name: i.name, status: i.status, shopName: i.externalShopName, lastSyncAt: i.lastSyncAt, lastError: i.lastError, lastErrorAt: i.lastErrorAt })),
    };
  }

  /** Revenue over time + order trends for the analytics page. */
  async revenue(organizationId: string, range: DateRange, granularity: 'day' | 'week' | 'month') {
    const trunc = granularity === 'month' ? 'month' : granularity === 'week' ? 'week' : 'day';
    const rows = await this.prisma.$queryRaw<{ bucket: Date; revenue: bigint; orders: bigint; cancelled: bigint }[]>`
      SELECT date_trunc(${trunc}, "placedAt") AS bucket,
             COALESCE(SUM(CASE WHEN status IN ('CONFIRMED','PROCESSING','SHIPPED','DELIVERED') THEN total ELSE 0 END), 0)::bigint AS revenue,
             COUNT(*)::bigint AS orders,
             COUNT(*) FILTER (WHERE status IN ('CANCELLED','REFUNDED'))::bigint AS cancelled
      FROM "Order"
      WHERE "organizationId" = ${organizationId}::uuid AND "placedAt" >= ${range.from} AND "placedAt" <= ${range.to}
      GROUP BY 1 ORDER BY 1 ASC`;
    return rows.map((r) => ({ bucket: r.bucket.toISOString().slice(0, 10), revenue: r.revenue.toString(), orders: Number(r.orders), cancelled: Number(r.cancelled) }));
  }

  /** Best-selling products by units and revenue, computed with a grouped join. */
  async topProducts(organizationId: string, range: DateRange, limit = 10) {
    const rows = await this.prisma.$queryRaw<{ productId: string | null; name: string; sku: string | null; units: bigint; revenue: bigint }[]>`
      SELECT oi."productId" AS "productId",
             COALESCE(p."name", oi."name") AS name,
             p."sku" AS sku,
             SUM(oi."quantity")::bigint AS units,
             SUM(oi."total")::bigint AS revenue
      FROM "OrderItem" oi
      JOIN "Order" o ON o."id" = oi."orderId"
      LEFT JOIN "Product" p ON p."id" = oi."productId"
      WHERE o."organizationId" = ${organizationId}::uuid
        AND o."placedAt" >= ${range.from} AND o."placedAt" <= ${range.to}
        AND o."status" IN ('CONFIRMED','PROCESSING','SHIPPED','DELIVERED')
      GROUP BY oi."productId", COALESCE(p."name", oi."name"), p."sku"
      ORDER BY revenue DESC
      LIMIT ${Math.min(50, Math.max(1, limit))}`;
    return rows.map((r) => ({ productId: r.productId, name: r.name, sku: r.sku, units: Number(r.units), revenue: r.revenue.toString() }));
  }

  /** Customer statistics: new vs returning, top customers, retention proxy. */
  async customers(organizationId: string, range: DateRange) {
    const [newCustomers, activeCustomers, totalCustomers, topCustomers, repeat] = await Promise.all([
      this.prisma.customer.count({ where: { organizationId, deletedAt: null, createdAt: { gte: range.from, lte: range.to } } }),
      this.prisma.order.groupBy({ by: ['customerId'], where: { organizationId, customerId: { not: null }, placedAt: { gte: range.from, lte: range.to } }, _count: { _all: true } }),
      this.prisma.customer.count({ where: { organizationId, deletedAt: null } }),
      this.prisma.$queryRaw<{ id: string; name: string; phone: string | null; orders: bigint; spent: bigint }[]>`
        SELECT c."id", c."name", c."phone", COUNT(o."id")::bigint AS orders, COALESCE(SUM(o."total"), 0)::bigint AS spent
        FROM "Customer" c JOIN "Order" o ON o."customerId" = c."id"
        WHERE o."organizationId" = ${organizationId}::uuid AND o."placedAt" >= ${range.from} AND o."placedAt" <= ${range.to}
          AND o."status" NOT IN ('CANCELLED','REFUNDED') AND c."deletedAt" IS NULL
        GROUP BY c."id" ORDER BY spent DESC LIMIT 10`,
      this.prisma.customer.count({ where: { organizationId, deletedAt: null, orderCount: { gte: 2 } } }),
    ]);
    const active = activeCustomers.length;
    const returning = activeCustomers.filter((c) => c._count._all >= 2).length;
    return {
      totalCustomers,
      newCustomers,
      activeCustomers: active,
      returningCustomers: returning,
      repeatCustomers: repeat,
      repeatRate: totalCustomers > 0 ? Math.round((repeat / totalCustomers) * 1000) / 10 : 0,
      topCustomers: topCustomers.map((c) => ({ id: c.id, name: c.name, phone: c.phone, orders: Number(c.orders), spent: c.spent.toString() })),
    };
  }

  /** Inventory insights: stock valuation, low/out-of-stock counts, slow movers. */
  async inventory(organizationId: string) {
    const [summary] = await this.prisma.$queryRaw<{ total: bigint; active: bigint; low: bigint; out: bigint; value: bigint | null }[]>`
      SELECT COUNT(*)::bigint AS total,
             COUNT(*) FILTER (WHERE status = 'ACTIVE')::bigint AS active,
             COUNT(*) FILTER (WHERE stock > 0 AND stock <= "lowStockThreshold")::bigint AS low,
             COUNT(*) FILTER (WHERE stock <= 0)::bigint AS out,
             COALESCE(SUM(price * stock), 0)::bigint AS value
      FROM "Product" WHERE "organizationId" = ${organizationId}::uuid AND "deletedAt" IS NULL`;
    const lowStock = await this.prisma.$queryRaw<{ id: string; name: string; sku: string; stock: number; threshold: number; price: bigint }[]>`
      SELECT "id", "name", "sku", "stock", "lowStockThreshold" AS threshold, "price"
      FROM "Product" WHERE "organizationId" = ${organizationId}::uuid AND "deletedAt" IS NULL AND "stock" <= "lowStockThreshold"
      ORDER BY "stock" ASC, "name" ASC LIMIT 15`;
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const slowMovers = await this.prisma.$queryRaw<{ id: string; name: string; sku: string; stock: number; sold: bigint }[]>`
      SELECT p."id", p."name", p."sku", p."stock", COALESCE(SUM(oi."quantity"), 0)::bigint AS sold
      FROM "Product" p
      LEFT JOIN "OrderItem" oi ON oi."productId" = p."id"
      LEFT JOIN "Order" o ON o."id" = oi."orderId" AND o."placedAt" >= ${since} AND o."status" IN ('CONFIRMED','PROCESSING','SHIPPED','DELIVERED')
      WHERE p."organizationId" = ${organizationId}::uuid AND p."deletedAt" IS NULL AND p."status" = 'ACTIVE' AND p."stock" > 0
      GROUP BY p."id" HAVING COALESCE(SUM(CASE WHEN o."id" IS NOT NULL THEN oi."quantity" ELSE 0 END), 0) = 0
      ORDER BY p."stock" DESC LIMIT 10`;
    return {
      totalProducts: Number(summary?.total ?? 0n),
      activeProducts: Number(summary?.active ?? 0n),
      lowStockCount: Number(summary?.low ?? 0n),
      outOfStockCount: Number(summary?.out ?? 0n),
      inventoryValue: (summary?.value ?? 0n).toString(),
      lowStock: lowStock.map((p) => ({ id: p.id, name: p.name, sku: p.sku, stock: p.stock, threshold: p.threshold, price: p.price.toString() })),
      slowMovers: slowMovers.map((p) => ({ id: p.id, name: p.name, sku: p.sku, stock: p.stock })),
    };
  }

  /** Sales by channel (order source). Revenue excludes cancelled/refunded orders, consistent with the dashboard KPI. */
  async channels(organizationId: string, range: DateRange) {
    const where = { organizationId, placedAt: { gte: range.from, lte: range.to } };
    const [all, valid] = await Promise.all([
      this.prisma.order.groupBy({ by: ['source'], where, _count: { _all: true } }),
      this.prisma.order.groupBy({ by: ['source'], where: { ...where, status: { in: [...REVENUE_STATUSES] } }, _sum: { total: true }, _count: { _all: true } }),
    ]);
    const validBySource = new Map(valid.map((v) => [v.source, v]));
    return all.map((r) => {
      const v = validBySource.get(r.source);
      return { source: r.source, orders: r._count._all, paidOrders: v?._count._all ?? 0, total: (v?._sum.total ?? 0n).toString() };
    });
  }
}

export type { Prisma };
