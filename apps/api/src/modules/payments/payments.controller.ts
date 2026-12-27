import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { PERMISSIONS } from '@rasana/shared';
import { OrgId, RequirePermissions } from '../../common/decorators/auth.decorators';
import { PaginationQueryDto, pageArgs, paginated } from '../../common/dto/common.dto';
import { PrismaService } from '../../common/prisma/prisma.service';

export class PaymentQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['PAID', 'UNPAID', 'FAILED', 'REFUNDED'])
  status?: string;

  @IsOptional()
  @IsIn(['ONLINE', 'CASH_ON_DELIVERY', 'CARD_TO_CARD', 'BANK_TRANSFER', 'OTHER'])
  method?: string;

  @IsOptional()
  @IsUUID()
  orderId?: string;
}

@ApiTags('Payments')
@ApiBearerAuth()
@Controller('payments')
export class PaymentsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PAYMENTS_READ)
  @ApiOperation({ summary: 'List payments (ledger) with totals' })
  async list(@OrgId() orgId: string, @Query() query: PaymentQueryDto) {
    const { page, perPage, skip, take } = pageArgs(query);
    const where: Prisma.PaymentWhereInput = { organizationId: orgId };
    if (query.status) where.status = query.status as Prisma.EnumPaymentStatusFilter['equals'];
    if (query.method) where.method = query.method as Prisma.EnumPaymentMethodFilter['equals'];
    if (query.orderId) where.orderId = query.orderId;
    const [rows, total, sums] = await this.prisma.$transaction([
      this.prisma.payment.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, include: { order: { select: { id: true, orderNumber: true, customer: { select: { name: true } } } } } }),
      this.prisma.payment.count({ where }),
      this.prisma.payment.groupBy({ by: ['status'], where: { organizationId: orgId }, orderBy: { status: 'asc' }, _sum: { amount: true }, _count: { _all: true } }),
    ]);
    return {
      ...paginated(rows.map((p) => ({ id: p.id, orderId: p.orderId, orderNumber: p.order.orderNumber, customerName: p.order.customer?.name ?? null, amount: p.amount, method: p.method, status: p.status, reference: p.reference, paidAt: p.paidAt, createdAt: p.createdAt })), total, page, perPage),
      meta: {
        page,
        perPage,
        total,
        totalPages: Math.max(1, Math.ceil(total / perPage)),
        totals: sums.map((s) => ({ status: s.status, count: typeof s._count === 'object' ? (s._count._all ?? 0) : 0, amount: (s._sum?.amount ?? 0n).toString() })),
      } as never,
    };
  }
}
