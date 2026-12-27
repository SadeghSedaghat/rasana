import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { PERMISSIONS } from '@rasana/shared';
import { APP_ENV, AppEnv } from '../../common/config/env';
import { AuthRequest, CurrentUser, OrgId, RequirePermissions } from '../../common/decorators/auth.decorators';
import { RawResponse } from '../../common/decorators/raw-response.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { AppException } from '../../common/utils/app-exception';
import { clientIp, userAgent } from '../../common/utils/request';
import { IntegrationsService } from './integrations.service';

function actor(req: AuthRequest) {
  return { userId: req.user!.id, email: req.user!.email, ip: clientIp(req), userAgent: userAgent(req) };
}

export class ConnectTokenDto {
  @ApiPropertyOptional({ description: 'Basalam Personal Access Token (created in the Basalam developer panel)' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(20)
  @MaxLength(4096)
  token: string;
}

export class TriggerSyncDto {
  @IsOptional()
  @IsIn(['PRODUCTS', 'ORDERS', 'FULL'])
  type?: 'PRODUCTS' | 'ORDERS' | 'FULL';
}

export class IntegrationSettingsDto {
  @IsOptional()
  @IsBoolean()
  autoSync?: boolean;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  syncIntervalMinutes?: number;

  @IsOptional()
  @IsBoolean()
  fullOrderSync?: boolean;
}

export class OAuthCallbackDto {
  @IsOptional()
  @IsString()
  @MaxLength(512)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  state?: string;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  error?: string;
}

export class PushProductDto {
  @IsString()
  @MaxLength(64)
  provider?: string;
}

@ApiTags('Integrations')
@ApiBearerAuth()
@Controller('integrations')
export class IntegrationsController {
  constructor(private readonly integrations: IntegrationsService, @Inject(APP_ENV) private readonly env: AppEnv) {}

  @Get()
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  @ApiOperation({ summary: 'List marketplace providers, connected integrations and health' })
  list(@OrgId() orgId: string) {
    return this.integrations.list(orgId);
  }

  @Get('providers')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  @ApiOperation({ summary: 'List available integration providers and their capabilities' })
  providers() {
    return this.integrations.listProviders();
  }

  // --- Sync jobs & logs -----------------------------------------------------

  @Get('sync-jobs')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  @ApiOperation({ summary: 'List synchronization jobs' })
  listJobs(@OrgId() orgId: string, @Query('integrationId') integrationId?: string, @Query('page') page?: string, @Query('perPage') perPage?: string, @Query('status') status?: string) {
    return this.integrations.listJobs(orgId, integrationId && /^[0-9a-f-]{36}$/i.test(integrationId) ? integrationId : null, { page: Number(page), perPage: Number(perPage), status });
  }

  @Get('sync-logs')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  @ApiOperation({ summary: 'List synchronization logs' })
  listLogs(@OrgId() orgId: string, @Query('syncJobId') syncJobId?: string, @Query('integrationId') integrationId?: string, @Query('page') page?: string, @Query('perPage') perPage?: string, @Query('level') level?: string) {
    const uuid = /^[0-9a-f-]{36}$/i;
    return this.integrations.listLogs(orgId, { page: Number(page), perPage: Number(perPage), syncJobId: syncJobId && uuid.test(syncJobId) ? syncJobId : undefined, integrationId: integrationId && uuid.test(integrationId) ? integrationId : undefined, level });
  }

  @Post('sync-jobs/:id/retry')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_SYNC)
  @ApiOperation({ summary: 'Retry a failed sync job' })
  retry(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.integrations.retryJob(orgId, id, actor(req));
  }

  @Post('sync-jobs/:id/cancel')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_SYNC)
  @ApiOperation({ summary: 'Cancel a queued sync job' })
  cancel(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.integrations.cancelJob(orgId, id, actor(req));
  }

  // --- Basalam OAuth2 redirect URI -------------------------------------------
  // Basalam redirects the user's browser here with ?code=&state=. This handler performs no state
  // change: it forwards the parameters to the web app, which (as an authenticated same-origin page)
  // POSTs them to /integrations/basalam/oauth/complete. That endpoint validates the single-use,
  // user-bound, hashed state server-side before exchanging the code — the documented CSRF defense.

  @Public()
  @RawResponse()
  @Get('basalam/callback')
  @ApiOperation({ summary: 'OAuth2 redirect URI registered with Basalam' })
  basalamCallback(@Query() query: OAuthCallbackDto, @Res() res: Response) {
    const target = new URL('/integrations/basalam/callback', this.env.appUrl);
    if (query.code) target.searchParams.set('code', query.code.slice(0, 512));
    if (query.state) target.searchParams.set('state', query.state.slice(0, 256));
    if (query.error) target.searchParams.set('error', query.error.slice(0, 256));
    res.redirect(302, target.toString());
  }

  @Post('basalam/oauth/complete')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Complete the Basalam Authorization Code flow (validates state, exchanges code server-side)' })
  completeOAuth(@Body() dto: OAuthCallbackDto, @Req() req: AuthRequest) {
    return this.integrations.completeOAuth({ code: dto.code, state: dto.state, error: dto.error }, actor(req));
  }

  // --- Basalam OAuth start ----------------------------------------------------

  @Post('basalam/oauth/start')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Start the Basalam Authorization Code flow (returns the consent URL and state)' })
  startOAuth(@OrgId() orgId: string, @Req() req: AuthRequest) {
    return this.integrations.startOAuth(orgId, actor(req));
  }

  @Post('basalam/connect-token')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Connect Basalam with a Personal Access Token' })
  connectToken(@OrgId() orgId: string, @Body() dto: ConnectTokenDto, @Req() req: AuthRequest) {
    return this.integrations.connectWithToken(orgId, dto.token, actor(req));
  }

  // --- Per-integration routes (must come after the static routes above) -----

  @Get(':id')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  @ApiOperation({ summary: 'Get an integration with capabilities' })
  get(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.integrations.get(orgId, id);
  }

  @Post(':id/test')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_SYNC)
  @ApiOperation({ summary: 'Verify stored credentials against the provider' })
  test(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.integrations.testConnection(orgId, id);
  }

  @Post(':id/sync')
  @HttpCode(202)
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_SYNC)
  @ApiOperation({ summary: 'Queue a manual synchronization (products, orders or full)' })
  sync(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: TriggerSyncDto, @Req() req: AuthRequest) {
    return this.integrations.triggerSync(orgId, id, dto.type ?? 'FULL', actor(req));
  }

  @Patch(':id/settings')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Update synchronization settings (auto-sync, interval)' })
  settings(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: IntegrationSettingsDto, @Req() req: AuthRequest) {
    return this.integrations.updateSettings(orgId, id, dto, actor(req));
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Disconnect an integration (deletes stored credentials locally)' })
  disconnect(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.integrations.disconnect(orgId, id, actor(req));
  }
}

@ApiTags('Integrations')
@ApiBearerAuth()
@Controller('products')
export class ProductPushController {
  constructor(private readonly integrations: IntegrationsService) {}

  @Post(':id/push-to-basalam')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.PRODUCTS_UPDATE, PERMISSIONS.INTEGRATIONS_MANAGE)
  @ApiOperation({ summary: 'Create or update the product on the connected Basalam store' })
  push(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.integrations.pushProduct(orgId, id, actor(req));
  }
}

void CurrentUser;
