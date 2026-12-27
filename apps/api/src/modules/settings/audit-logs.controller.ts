import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PERMISSIONS } from '@rasana/shared';
import { OrgId, RequirePermissions } from '../../common/decorators/auth.decorators';
import { PaginationQueryDto, pageArgs, paginated } from '../../common/dto/common.dto';
import { PrismaService } from '../../common/prisma/prisma.service';

export class AuditQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  action?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  entityType?: string;

  @IsOptional()
  @IsUUID()
  actorUserId?: string;

  @IsOptional()
  @IsString()
  from?: string;

  @IsOptional()
  @IsString()
  to?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

@ApiTags('Audit Logs')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditLogsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.AUDIT_READ)
  @ApiOperation({ summary: 'List audit logs of the current organization (filter by action, entity, actor, date)' })
  async list(@OrgId() orgId: string, @Query() query: AuditQueryDto) {
    const { page, perPage, skip, take } = pageArgs(query);
    const where: Prisma.AuditLogWhereInput = { organizationId: orgId };
    if (query.action) where.action = { contains: query.action.slice(0, 80), mode: 'insensitive' };
    if (query.entityType) where.entityType = query.entityType;
    if (query.actorUserId) where.actorUserId = query.actorUserId;
    if (query.from || query.to) {
      const from = query.from ? new Date(query.from) : null;
      const to = query.to ? new Date(query.to) : null;
      where.createdAt = { ...(from && !Number.isNaN(from.getTime()) ? { gte: from } : {}), ...(to && !Number.isNaN(to.getTime()) ? { lte: to } : {}) };
    }
    const [rows, total, actions] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: query.sortOrder === 'asc' ? 'asc' : 'desc' }, skip, take, include: { actor: { select: { name: true } } } }),
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({ where: { organizationId: orgId }, distinct: ['action'], select: { action: true }, orderBy: { action: 'asc' }, take: 200 }),
    ]);
    return {
      ...paginated(
        rows.map((r) => ({ id: r.id, action: r.action, entityType: r.entityType, entityId: r.entityId, actorEmail: r.actorEmail, actorName: r.actor?.name ?? null, actorUserId: r.actorUserId, ip: r.ip, userAgent: r.userAgent, metadata: r.metadata, createdAt: r.createdAt })),
        total,
        page,
        perPage,
      ),
      meta: { page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)), actions: actions.map((a) => a.action) } as never,
    };
  }
}
