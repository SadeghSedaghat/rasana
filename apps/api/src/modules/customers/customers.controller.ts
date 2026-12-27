import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@rasana/shared';
import { AuthRequest, OrgId, RequirePermissions } from '../../common/decorators/auth.decorators';
import { clientIp, userAgent } from '../../common/utils/request';
import { CreateCustomerDto, CustomerQueryDto, UpdateCustomerDto } from './customers.dto';
import { CustomersService } from './customers.service';

function actor(req: AuthRequest) {
  return { userId: req.user!.id, email: req.user!.email, ip: clientIp(req), userAgent: userAgent(req) };
}

@ApiTags('Customers')
@ApiBearerAuth()
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.CUSTOMERS_READ)
  @ApiOperation({ summary: 'List customers with search, sorting and pagination' })
  list(@OrgId() orgId: string, @Query() query: CustomerQueryDto) {
    return this.customers.list(orgId, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.CUSTOMERS_CREATE)
  @ApiOperation({ summary: 'Create a customer' })
  create(@OrgId() orgId: string, @Body() dto: CreateCustomerDto, @Req() req: AuthRequest) {
    return this.customers.create(orgId, dto, actor(req));
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.CUSTOMERS_READ)
  @ApiOperation({ summary: 'Customer profile with purchase history and stats' })
  get(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.customers.get(orgId, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.CUSTOMERS_UPDATE)
  @ApiOperation({ summary: 'Update a customer' })
  update(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateCustomerDto, @Req() req: AuthRequest) {
    return this.customers.update(orgId, id, dto, actor(req));
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.CUSTOMERS_DELETE)
  @ApiOperation({ summary: 'Soft-delete a customer' })
  remove(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.customers.remove(orgId, id, actor(req));
  }
}
