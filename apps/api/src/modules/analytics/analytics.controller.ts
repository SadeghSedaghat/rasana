import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@rasana/shared';
import { OrgId, RequirePermissions } from '../../common/decorators/auth.decorators';
import { AnalyticsService, parseRange } from './analytics.service';

@ApiTags('Analytics')
@ApiBearerAuth()
@Controller()
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get('dashboard')
  @RequirePermissions(PERMISSIONS.ANALYTICS_READ)
  @ApiQuery({ name: 'from', required: false, description: 'ISO date (inclusive). Default: 30 days ago' })
  @ApiQuery({ name: 'to', required: false, description: 'ISO date (inclusive). Default: now' })
  @ApiOperation({ summary: 'Operational dashboard (KPIs, revenue series, status distribution, recent activity, integration health)' })
  dashboard(@OrgId() orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.analytics.dashboard(orgId, parseRange(from, to));
  }

  @Get('analytics/revenue')
  @RequirePermissions(PERMISSIONS.ANALYTICS_READ)
  @ApiOperation({ summary: 'Revenue and order trend series (day / week / month buckets)' })
  revenue(@OrgId() orgId: string, @Query('from') from?: string, @Query('to') to?: string, @Query('granularity') granularity?: string) {
    const g = granularity === 'week' || granularity === 'month' ? granularity : 'day';
    return this.analytics.revenue(orgId, parseRange(from, to), g);
  }

  @Get('analytics/products')
  @RequirePermissions(PERMISSIONS.ANALYTICS_READ)
  @ApiOperation({ summary: 'Best-selling products' })
  topProducts(@OrgId() orgId: string, @Query('from') from?: string, @Query('to') to?: string, @Query('limit') limit?: string) {
    return this.analytics.topProducts(orgId, parseRange(from, to), Number(limit) || 10);
  }

  @Get('analytics/customers')
  @RequirePermissions(PERMISSIONS.ANALYTICS_READ)
  @ApiOperation({ summary: 'Customer statistics and top customers' })
  customers(@OrgId() orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.analytics.customers(orgId, parseRange(from, to));
  }

  @Get('analytics/inventory')
  @RequirePermissions(PERMISSIONS.ANALYTICS_READ)
  @ApiOperation({ summary: 'Inventory insights (valuation, low stock, slow movers)' })
  inventory(@OrgId() orgId: string) {
    return this.analytics.inventory(orgId);
  }

  @Get('analytics/channels')
  @RequirePermissions(PERMISSIONS.ANALYTICS_READ)
  @ApiOperation({ summary: 'Orders and revenue by sales channel' })
  channels(@OrgId() orgId: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.analytics.channels(orgId, parseRange(from, to));
  }
}
