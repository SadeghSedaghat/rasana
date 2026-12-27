import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@rasana/shared';
import { Inject } from '@nestjs/common';
import { APP_ENV, AppEnv } from '../../common/config/env';
import { OrgId, RequirePermissions } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QueueService } from '../../common/queue/queue.service';

@ApiTags('Background Jobs')
@ApiBearerAuth()
@Controller('jobs')
export class JobsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Get('overview')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  @ApiOperation({ summary: 'Queue health and recent sync job statistics for the organization' })
  async overview(@OrgId() orgId: string) {
    const [queue, grouped, recent] = await Promise.all([
      this.queue.queueHealth(),
      this.prisma.syncJob.groupBy({ by: ['status'], where: { organizationId: orgId }, _count: { _all: true } }),
      this.prisma.syncJob.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, type: true, status: true, trigger: true, createdCount: true, updatedCount: true, failedCount: true, queuedAt: true, startedAt: true, finishedAt: true, errorMessage: true } }),
    ]);
    const deadLetter = await this.prisma.syncJob.findMany({ where: { organizationId: orgId, status: 'FAILED' }, orderBy: { finishedAt: 'desc' }, take: 10, select: { id: true, type: true, errorMessage: true, attempts: true, finishedAt: true } });
    return {
      queue,
      worker: { scheduledSyncEnabled: true, analyticsAggregation: true, note: 'Processed by @rasana/worker via BullMQ (Redis)' },
      countsByStatus: Object.fromEntries(grouped.map((g) => [g.status, g._count._all])),
      recent,
      deadLetter,
    };
  }

  @Post('analytics/refresh')
  @HttpCode(202)
  @RequirePermissions(PERMISSIONS.ANALYTICS_READ)
  @ApiOperation({ summary: 'Queue an analytics roll-up refresh for the organization' })
  async refreshAnalytics(@OrgId() orgId: string) {
    await this.queue.enqueueAnalytics(orgId);
    return { queued: true };
  }
}
