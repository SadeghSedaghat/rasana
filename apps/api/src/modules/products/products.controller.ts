import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@rasana/shared';
import { AuthRequest, OrgId, RequirePermissions } from '../../common/decorators/auth.decorators';
import { PaginationQueryDto } from '../../common/dto/common.dto';
import { AppException } from '../../common/utils/app-exception';
import { clientIp, userAgent } from '../../common/utils/request';
import { UploadedImage, UploadsService } from '../uploads/uploads.service';
import { AdjustStockDto, BulkProductActionDto, CreateProductDto, ProductImageDto, ProductQueryDto, UpdateProductDto } from './products.dto';
import { Actor, ProductsService } from './products.service';

function actor(req: AuthRequest): Actor {
  return { userId: req.user!.id, email: req.user!.email, ip: clientIp(req), userAgent: userAgent(req) };
}

@ApiTags('Products')
@ApiBearerAuth()
@Controller('products')
export class ProductsController {
  constructor(
    private readonly products: ProductsService,
    private readonly uploads: UploadsService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PRODUCTS_READ)
  @ApiOperation({ summary: 'List products with search, filters, sorting and pagination' })
  list(@OrgId() orgId: string, @Query() query: ProductQueryDto) {
    return this.products.list(orgId, query);
  }

  @Post()
  @RequirePermissions(PERMISSIONS.PRODUCTS_CREATE)
  @ApiOperation({ summary: 'Create a product' })
  create(@OrgId() orgId: string, @Body() dto: CreateProductDto, @Req() req: AuthRequest) {
    return this.products.create(orgId, dto, actor(req));
  }

  @Post('bulk')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.PRODUCTS_UPDATE)
  @ApiOperation({ summary: 'Bulk activate / deactivate / archive / delete / adjust stock (delete requires products:delete)' })
  bulk(@OrgId() orgId: string, @Body() dto: BulkProductActionDto, @Req() req: AuthRequest) {
    const allowed = req.membership!.permissions;
    if (dto.action === 'delete' && !allowed.includes(PERMISSIONS.PRODUCTS_DELETE)) {
      throw AppException.forbidden('INSUFFICIENT_PERMISSIONS', 'You do not have permission to delete products');
    }
    if (dto.action === 'adjust_stock' && !allowed.includes(PERMISSIONS.INVENTORY_ADJUST)) {
      throw AppException.forbidden('INSUFFICIENT_PERMISSIONS', 'You do not have permission to adjust inventory');
    }
    return this.products.bulk(orgId, dto, actor(req));
  }

  @Get(':id')
  @RequirePermissions(PERMISSIONS.PRODUCTS_READ)
  @ApiOperation({ summary: 'Get a product with variants, images and inventory summary' })
  get(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.products.get(orgId, id);
  }

  @Patch(':id')
  @RequirePermissions(PERMISSIONS.PRODUCTS_UPDATE)
  @ApiOperation({ summary: 'Update a product' })
  update(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateProductDto, @Req() req: AuthRequest) {
    return this.products.update(orgId, id, dto, actor(req));
  }

  @Delete(':id')
  @RequirePermissions(PERMISSIONS.PRODUCTS_DELETE)
  @ApiOperation({ summary: 'Soft-delete a product' })
  remove(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.products.remove(orgId, id, actor(req));
  }

  @Get(':id/inventory')
  @RequirePermissions(PERMISSIONS.INVENTORY_READ)
  @ApiOperation({ summary: 'Inventory transaction history for a product' })
  inventory(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Query() query: PaginationQueryDto) {
    return this.products.getInventoryHistory(orgId, id, query);
  }

  @Post(':id/inventory/adjust')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.INVENTORY_ADJUST)
  @ApiOperation({ summary: 'Adjust stock (positive restock or negative write-off)' })
  adjust(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: AdjustStockDto, @Req() req: AuthRequest) {
    return this.products.adjustStock(orgId, id, dto, actor(req));
  }

  @Post(':id/images')
  @RequirePermissions(PERMISSIONS.PRODUCTS_UPDATE)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 3 * 1024 * 1024, files: 1 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, alt: { type: 'string' }, isPrimary: { type: 'boolean' } } } })
  @ApiOperation({ summary: 'Upload a product image (JPEG/PNG/WebP/GIF, max 3 MB)' })
  async uploadImage(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @UploadedFile() file: UploadedImage, @Body() dto: ProductImageDto, @Req() req: AuthRequest) {
    // Verify the product belongs to the tenant BEFORE persisting the file.
    await this.products.get(orgId, id);
    const saved = await this.uploads.saveProductImage(file);
    const isPrimary = dto.isPrimary === true || (dto.isPrimary as unknown as string) === 'true';
    return this.products.addImage(orgId, id, { filename: saved.filename, url: saved.url, alt: dto.alt, isPrimary }, actor(req));
  }

  @Delete(':id/images/:imageId')
  @RequirePermissions(PERMISSIONS.PRODUCTS_UPDATE)
  @ApiOperation({ summary: 'Remove a product image' })
  async removeImage(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Param('imageId', new ParseUUIDPipe()) imageId: string, @Req() req: AuthRequest) {
    const image = await this.products.removeImage(orgId, id, imageId, actor(req));
    return image;
  }

  @Post(':id/images/:imageId/primary')
  @HttpCode(200)
  @RequirePermissions(PERMISSIONS.PRODUCTS_UPDATE)
  @ApiOperation({ summary: 'Set the primary image' })
  setPrimary(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Param('imageId', new ParseUUIDPipe()) imageId: string) {
    return this.products.setPrimaryImage(orgId, id, imageId);
  }
}
