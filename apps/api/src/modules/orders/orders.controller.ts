import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@rasana/shared';
import { AuthRequest, OrgId, RequirePermissions } from '../../common/decorators/auth.decorators';
import { AppException } from '../../common/utils/app-exception';
import { clientIp, userAgent } from '../../common/utils/request';
import { CreateOrderDto, OrderQueryDto, RecordPaymentDto, UpdateOrderShippingDto, UpdateOrderStatusDto } from './orders.dto';
import { OrdersService } from './orders.service';

function actor(req: AuthRequest) {
  return { userId: req.user!.id, email: req.user!.email, ip: clientIp(req), userAgent: userAgent(req), permissions: req.membership?.permissions ?? [] };
}

@ApiTags('Orders')
@ApiBearerAuth()
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ORDERS_READ)
  @ApiOperation({ summary: 'List orders with search, filters, sorting and pagination' })
  list(@OrgId() orgId: string, @Query() query: OrderQueryDto) {
    return this.orders.list(orgId, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.ORDERS_CREATE)
  @ApiOperation({ summary: 'Create a manual order (prices and totals are computed server-side)' })
  create(@OrgId() orgId: string, @Body() dto: CreateOrderDto, @Req() req: AuthRequest) {
    return this.orders.create(orgId, dto, actor(req));
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.ORDERS_READ)
  @ApiOperation({ summary: 'Order details with items, payments, history and allowed transitions' })
  get(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.orders.get(orgId, id);
  }

  @Patch(':id/status')
  @RequirePermissions(PERMISSIONS.ORDERS_UPDATE)
  @ApiOperation({ summary: 'Transition order status (validated by the order state machine)' })
  updateStatus(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateOrderStatusDto, @Req() req: AuthRequest) {
    const to = dto.status;
    if ((to === 'CANCELLED' || to === 'REFUNDED') && !req.membership!.permissions.includes(PERMISSIONS.ORDERS_CANCEL)) {
      throw AppException.forbidden('INSUFFICIENT_PERMISSIONS', 'Cancelling or refunding orders requires the orders:cancel permission');
    }
    return this.orders.updateStatus(orgId, id, dto, actor(req));
  }

  @Patch(':id/shipping')
  @RequirePermissions(PERMISSIONS.ORDERS_UPDATE)
  @ApiOperation({ summary: 'Edit shipping details, tracking code and notes' })
  updateShipping(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateOrderShippingDto, @Req() req: AuthRequest) {
    return this.orders.updateShipping(orgId, id, dto, actor(req));
  }

  @Post(':id/payments')
  @RequirePermissions(PERMISSIONS.PAYMENTS_MANAGE)
  @ApiOperation({ summary: 'Record a payment against the order balance' })
  recordPayment(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: RecordPaymentDto, @Req() req: AuthRequest) {
    return this.orders.recordPayment(orgId, id, dto, actor(req));
  }
}
