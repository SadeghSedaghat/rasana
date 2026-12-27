import type { Job } from 'bullmq';
import type { PrismaClient } from '@prisma/client';
import { AnalyticsAggregatePayload, LoggerLike } from '@rasana/shared';

export interface AnalyticsProcessorDeps {
  prisma: PrismaClient;
  logger: LoggerLike;
  redis: { set(key: string, value: string, mode: 'EX', ttlSeconds: number): Promise<unknown> };
}

/**
 * Pre-computes daily operational roll-ups (last 30 days, per organization) with SQL aggregation
 * and caches them in Redis. The analytics API falls back to live queries when the cache is cold.
 */
export class AnalyticsProcessor {
  constructor(private readonly deps: AnalyticsProcessorDeps) {}

  async process(job: Job<AnalyticsAggregatePayload>): Promise<{ organizations: number }> {
    const orgs = await this.deps.prisma.organization.findMany({
      where: { deletedAt: null, ...(job.data.organizationId ? { id: job.data.organizationId } : {}) },
      select: { id: true },
    });
    for (const org of orgs) {
      const rows = await this.deps.prisma.$queryRaw<{ day: Date; revenue: bigint; orders: bigint }[]>`
        SELECT date_trunc('day', "placedAt") AS day,
               COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED','REFUNDED') THEN total ELSE 0 END), 0)::bigint AS revenue,
               COUNT(*)::bigint AS orders
        FROM "Order"
        WHERE "organizationId" = ${org.id}::uuid AND "placedAt" >= NOW() - INTERVAL '30 days'
        GROUP BY 1 ORDER BY 1`;
      const snapshot = {
        generatedAt: new Date().toISOString(),
        days: rows.map((r) => ({ day: r.day.toISOString().slice(0, 10), revenue: r.revenue.toString(), orders: Number(r.orders) })),
      };
      await this.deps.redis.set(`rasana:analytics:daily:${org.id}`, JSON.stringify(snapshot), 'EX', 3600);
    }
    this.deps.logger.info({ organizations: orgs.length }, 'Analytics roll-up refreshed');
    return { organizations: orgs.length };
  }
}
