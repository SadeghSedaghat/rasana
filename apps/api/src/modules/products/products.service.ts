import { Inject, Injectable } from '@nestjs/common';
import { InventoryTransactionType, Prisma, ProductStatus } from '@prisma/client';
import { APP_ENV, AppEnv } from '../../common/config/env';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { pageArgs, paginated } from '../../common/dto/common.dto';
import { AppException } from '../../common/utils/app-exception';
import { AdjustStockDto, BulkProductActionDto, CreateProductDto, ProductQueryDto, UpdateProductDto } from './products.dto';

export interface Actor {
  userId: string;
  email: string;
  ip?: string | null;
  userAgent?: string | null;
}

interface TxClient {
  product: Prisma.TransactionClient['product'];
  productVariant: Prisma.TransactionClient['productVariant'];
  inventoryTransaction: Prisma.TransactionClient['inventoryTransaction'];
  category: Prisma.TransactionClient['category'];
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  async list(organizationId: string, query: ProductQueryDto) {
    const { page, perPage, skip, take } = pageArgs(query);
    const where: Prisma.ProductWhereInput = { organizationId, deletedAt: null };
    if (query.status) where.status = query.status as ProductStatus;
    if (query.categoryId) where.categoryId = query.categoryId;
    if (query.search) {
      const q = query.search.trim().slice(0, 100);
      where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { sku: { contains: q, mode: 'insensitive' } }, { barcode: { contains: q, mode: 'insensitive' } }];
    }
    const sortBy = query.sortBy ?? 'createdAt';
    const sortOrder = query.sortOrder ?? 'desc';
    // Low-stock filter uses a column-to-column comparison, which Prisma cannot express directly — resolve IDs with a parameterised query.
    if (query.lowStock === 'true') {
      const ids = await this.prisma.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Product" WHERE "organizationId" = ${organizationId}::uuid AND "deletedAt" IS NULL AND "stock" <= "lowStockThreshold"`;
      where.id = { in: ids.map((r) => r.id) };
    }

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.product.findMany({
        where,
        orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
        skip,
        take,
        include: {
          category: { select: { id: true, name: true } },
          images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }], take: 1, select: { id: true, url: true, alt: true } },
          _count: { select: { variants: { where: { deletedAt: null } } } },
        },
      }),
      this.prisma.product.count({ where }),
    ]);

    const items = rows.map((p) => this.toDto(p));
    return paginated(items, total, page, perPage);
  }

  async get(organizationId: string, id: string) {
    const product = await this.prisma.product.findFirst({
      where: { id, organizationId, deletedAt: null },
      include: {
        category: { select: { id: true, name: true, externalId: true } },
        images: { orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }] },
        variants: { where: { deletedAt: null }, orderBy: { createdAt: 'asc' } },
        _count: { select: { orderItems: true, inventoryTransactions: true } },
      },
    });
    if (!product) throw AppException.notFound('PRODUCT_NOT_FOUND', 'Product not found');
    return {
      ...this.toDto(product, product.variants.length),
      category: product.category,
      description: product.description,
      shortDescription: product.shortDescription,
      compareAtPrice: product.compareAtPrice,
      costPrice: product.costPrice,
      lowStockThreshold: product.lowStockThreshold,
      weight: product.weight,
      barcode: product.barcode,
      images: product.images,
      variants: product.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku, price: v.price, stock: v.stock, attributes: v.attributes, externalId: v.externalId, isActive: v.isActive })),
      externalId: product.externalId,
      externalStatus: product.externalStatus,
      lastSyncedAt: product.lastSyncedAt,
      createdById: product.createdById,
      updatedById: product.updatedById,
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
      orderItemCount: product._count.orderItems,
      inventoryTransactionCount: product._count.inventoryTransactions,
    };
  }

  async getInventoryHistory(organizationId: string, productId: string, query: { page?: number; perPage?: number }) {
    const exists = await this.prisma.product.findFirst({ where: { id: productId, organizationId, deletedAt: null }, select: { id: true } });
    if (!exists) throw AppException.notFound('PRODUCT_NOT_FOUND', 'Product not found');
    const { page, perPage, skip, take } = pageArgs(query);
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.inventoryTransaction.findMany({ where: { organizationId, productId }, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.inventoryTransaction.count({ where: { organizationId, productId } }),
    ]);
    return paginated(rows, total, page, perPage);
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  async create(organizationId: string, dto: CreateProductDto, actor: Actor) {
    await this.assertCategory(organizationId, dto.categoryId);
    const initialStock = dto.stock ?? 0;
    const hasVariants = !!dto.variants?.length;
    if (hasVariants) this.assertUniqueVariantSkus(dto.variants!.map((v) => v.sku));

    try {
      const product = await this.prisma.$transaction(async (tx) => {
        const created = await tx.product.create({
          data: {
            organizationId,
            categoryId: dto.categoryId ?? null,
            name: dto.name,
            sku: dto.sku,
            barcode: dto.barcode ?? null,
            shortDescription: dto.shortDescription ?? null,
            description: dto.description ?? null,
            price: BigInt(dto.price),
            compareAtPrice: dto.compareAtPrice !== undefined ? BigInt(dto.compareAtPrice) : null,
            costPrice: dto.costPrice !== undefined ? BigInt(dto.costPrice) : null,
            stock: initialStock,
            lowStockThreshold: dto.lowStockThreshold ?? 5,
            status: (dto.status ?? 'DRAFT') as ProductStatus,
            weight: dto.weight ?? null,
            createdById: actor.userId,
            updatedById: actor.userId,
          },
        });
        if (hasVariants) {
          await this.replaceVariants(tx, organizationId, created.id, dto.variants!);
          await this.recomputeVariantStock(tx, organizationId, created.id, actor.userId, 'INITIAL', 'Initial variant stock');
        } else if (initialStock > 0) {
          await tx.inventoryTransaction.create({
            data: { organizationId, productId: created.id, type: 'INITIAL', quantity: initialStock, balanceAfter: initialStock, reason: 'Initial stock', createdById: actor.userId },
          });
        }
        return created;
      });
      await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'product.created', entityType: 'Product', entityId: product.id, metadata: { name: product.name, sku: product.sku }, ip: actor.ip, userAgent: actor.userAgent });
      return this.get(organizationId, product.id);
    } catch (err) {
      this.rethrowUnique(err, 'A product with this SKU already exists');
    }
  }

  async update(organizationId: string, id: string, dto: UpdateProductDto, actor: Actor) {
    const existing = await this.prisma.product.findFirst({ where: { id, organizationId, deletedAt: null } });
    if (!existing) throw AppException.notFound('PRODUCT_NOT_FOUND', 'Product not found');
    if (dto.categoryId !== undefined && dto.categoryId !== null) await this.assertCategory(organizationId, dto.categoryId);
    if (dto.variants) this.assertUniqueVariantSkus(dto.variants.map((v) => v.sku));
    const manualStockChange = dto.stock !== undefined && dto.stock !== existing.stock && !dto.variants;

    try {
      await this.prisma.$transaction(async (tx) => {
        const data: Prisma.ProductUncheckedUpdateInput = { updatedById: actor.userId };
        if (dto.name !== undefined) data.name = dto.name;
        if (dto.sku !== undefined) data.sku = dto.sku;
        if (dto.barcode !== undefined) data.barcode = dto.barcode || null;
        if (dto.categoryId !== undefined) data.categoryId = dto.categoryId;
        if (dto.shortDescription !== undefined) data.shortDescription = dto.shortDescription || null;
        if (dto.description !== undefined) data.description = dto.description || null;
        if (dto.price !== undefined) data.price = BigInt(dto.price);
        if (dto.compareAtPrice !== undefined) data.compareAtPrice = dto.compareAtPrice === null ? null : BigInt(dto.compareAtPrice);
        if (dto.costPrice !== undefined) data.costPrice = dto.costPrice === null ? null : BigInt(dto.costPrice);
        if (dto.lowStockThreshold !== undefined) data.lowStockThreshold = dto.lowStockThreshold;
        if (dto.status !== undefined) data.status = dto.status as ProductStatus;
        if (dto.weight !== undefined) data.weight = dto.weight;

        if (dto.variants) {
          await this.replaceVariants(tx, organizationId, id, dto.variants);
          await tx.product.update({ where: { id }, data });
          await this.recomputeVariantStock(tx, organizationId, id, actor.userId, 'ADJUSTMENT', 'Stock recalculated from variants');
        } else if (manualStockChange) {
          const delta = dto.stock! - existing.stock;
          await tx.product.update({ where: { id }, data: { ...data, stock: dto.stock! } });
          await tx.inventoryTransaction.create({
            data: { organizationId, productId: id, type: 'ADJUSTMENT', quantity: delta, balanceAfter: dto.stock!, reason: 'Stock edited on product form', createdById: actor.userId },
          });
        } else {
          await tx.product.update({ where: { id }, data });
        }
      });
      await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'product.updated', entityType: 'Product', entityId: id, metadata: { fields: Object.keys(dto) }, ip: actor.ip, userAgent: actor.userAgent });
      if (manualStockChange) await this.maybeNotifyLowStock(organizationId, id, dto.stock!, existing.stock);
      return this.get(organizationId, id);
    } catch (err) {
      this.rethrowUnique(err, 'A product with this SKU already exists');
    }
  }

  async remove(organizationId: string, id: string, actor: Actor) {
    const existing = await this.prisma.product.findFirst({ where: { id, organizationId, deletedAt: null }, select: { id: true, name: true, sku: true } });
    if (!existing) throw AppException.notFound('PRODUCT_NOT_FOUND', 'Product not found');
    await this.prisma.$transaction([
      this.prisma.product.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED', updatedById: actor.userId } }),
      this.prisma.productVariant.updateMany({ where: { productId: id, organizationId, deletedAt: null }, data: { deletedAt: new Date(), isActive: false } }),
    ]);
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'product.deleted', entityType: 'Product', entityId: id, metadata: { name: existing.name, sku: existing.sku }, ip: actor.ip, userAgent: actor.userAgent });
    return { deleted: true };
  }

  async adjustStock(organizationId: string, id: string, dto: AdjustStockDto, actor: Actor) {
    if (dto.quantity === 0) throw AppException.badRequest('INVALID_QUANTITY', 'Quantity must not be zero');
    const result = await this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id, organizationId, deletedAt: null } });
      if (!product) throw AppException.notFound('PRODUCT_NOT_FOUND', 'Product not found');
      const next = product.stock + dto.quantity;
      if (next < 0) throw AppException.badRequest('INSUFFICIENT_STOCK', `Adjustment would make stock negative (current stock: ${product.stock})`);
      await tx.product.update({ where: { id }, data: { stock: next, updatedById: actor.userId } });
      await tx.inventoryTransaction.create({
        data: {
          organizationId,
          productId: id,
          type: dto.quantity > 0 ? 'RESTOCK' : 'ADJUSTMENT',
          quantity: dto.quantity,
          balanceAfter: next,
          reason: dto.reason || (dto.quantity > 0 ? 'Manual restock' : 'Manual adjustment'),
          createdById: actor.userId,
        },
      });
      return { previousStock: product.stock, stock: next };
    });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'inventory.adjusted', entityType: 'Product', entityId: id, metadata: { delta: dto.quantity, ...result }, ip: actor.ip, userAgent: actor.userAgent });
    await this.maybeNotifyLowStock(organizationId, id, result.stock, result.previousStock);
    return result;
  }

  /** Applies an action to up to 100 products atomically; products from other tenants are silently excluded and reported. */
  async bulk(organizationId: string, dto: BulkProductActionDto, actor: Actor) {
    const uniqueIds = Array.from(new Set(dto.ids));
    const products = await this.prisma.product.findMany({ where: { id: { in: uniqueIds }, organizationId, deletedAt: null }, select: { id: true, stock: true, lowStockThreshold: true } });
    const foundIds = products.map((p) => p.id);
    if (foundIds.length === 0) return { affected: 0, notFound: uniqueIds.length };

    await this.prisma.$transaction(async (tx) => {
      switch (dto.action) {
        case 'activate':
          await tx.product.updateMany({ where: { id: { in: foundIds }, organizationId }, data: { status: 'ACTIVE', updatedById: actor.userId } });
          break;
        case 'deactivate':
          await tx.product.updateMany({ where: { id: { in: foundIds }, organizationId }, data: { status: 'DRAFT', updatedById: actor.userId } });
          break;
        case 'archive':
          await tx.product.updateMany({ where: { id: { in: foundIds }, organizationId }, data: { status: 'ARCHIVED', updatedById: actor.userId } });
          break;
        case 'delete': {
          const now = new Date();
          await tx.product.updateMany({ where: { id: { in: foundIds }, organizationId }, data: { deletedAt: now, status: 'ARCHIVED', updatedById: actor.userId } });
          await tx.productVariant.updateMany({ where: { productId: { in: foundIds }, organizationId, deletedAt: null }, data: { deletedAt: now, isActive: false } });
          break;
        }
        case 'adjust_stock': {
          const delta = dto.quantity ?? 0;
          if (delta === 0) throw AppException.badRequest('INVALID_QUANTITY', 'quantity is required for adjust_stock');
          for (const p of products) {
            const next = p.stock + delta;
            if (next < 0) throw AppException.badRequest('INSUFFICIENT_STOCK', `Adjustment would make stock negative for one of the selected products (current stock: ${p.stock})`);
            await tx.product.update({ where: { id: p.id }, data: { stock: next, updatedById: actor.userId } });
            await tx.inventoryTransaction.create({ data: { organizationId, productId: p.id, type: delta > 0 ? 'RESTOCK' : 'ADJUSTMENT', quantity: delta, balanceAfter: next, reason: 'Bulk stock adjustment', createdById: actor.userId } });
          }
          break;
        }
      }
    });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: `product.bulk_${dto.action}`, entityType: 'Product', metadata: { count: foundIds.length, ids: foundIds.slice(0, 50) }, ip: actor.ip, userAgent: actor.userAgent });
    return { affected: foundIds.length, notFound: uniqueIds.length - foundIds.length };
  }

  // -------------------------------------------------------------------------
  // Images
  // -------------------------------------------------------------------------

  async addImage(organizationId: string, productId: string, file: { filename: string; url: string; alt?: string; isPrimary?: boolean }, actor: Actor) {
    const product = await this.prisma.product.findFirst({ where: { id: productId, organizationId, deletedAt: null }, select: { id: true } });
    if (!product) throw AppException.notFound('PRODUCT_NOT_FOUND', 'Product not found');
    const count = await this.prisma.productImage.count({ where: { productId } });
    if (count >= 10) throw AppException.badRequest('IMAGE_LIMIT_REACHED', 'A product can have at most 10 images');
    const image = await this.prisma.$transaction(async (tx) => {
      const makePrimary = !!file.isPrimary || count === 0;
      if (makePrimary) await tx.productImage.updateMany({ where: { productId }, data: { isPrimary: false } });
      return tx.productImage.create({ data: { organizationId, productId, url: file.url, alt: file.alt?.slice(0, 200) || null, isPrimary: makePrimary, sortOrder: count } });
    });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'product.image_added', entityType: 'Product', entityId: productId, metadata: { imageId: image.id }, ip: actor.ip, userAgent: actor.userAgent });
    return image;
  }

  async removeImage(organizationId: string, productId: string, imageId: string, actor: Actor) {
    const image = await this.prisma.productImage.findFirst({ where: { id: imageId, productId, organizationId } });
    if (!image) throw AppException.notFound('IMAGE_NOT_FOUND', 'Image not found');
    await this.prisma.$transaction(async (tx) => {
      await tx.productImage.delete({ where: { id: imageId } });
      if (image.isPrimary) {
        const next = await tx.productImage.findFirst({ where: { productId }, orderBy: { sortOrder: 'asc' } });
        if (next) await tx.productImage.update({ where: { id: next.id }, data: { isPrimary: true } });
      }
    });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'product.image_removed', entityType: 'Product', entityId: productId, metadata: { imageId }, ip: actor.ip, userAgent: actor.userAgent });
    return { deleted: true };
  }

  async setPrimaryImage(organizationId: string, productId: string, imageId: string) {
    const image = await this.prisma.productImage.findFirst({ where: { id: imageId, productId, organizationId } });
    if (!image) throw AppException.notFound('IMAGE_NOT_FOUND', 'Image not found');
    await this.prisma.$transaction([
      this.prisma.productImage.updateMany({ where: { productId }, data: { isPrimary: false } }),
      this.prisma.productImage.update({ where: { id: imageId }, data: { isPrimary: true } }),
    ]);
    return { updated: true };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private toDto(p: { id: string; name: string; sku: string; price: bigint; stock: number; lowStockThreshold: number; status: ProductStatus; shortDescription: string | null; category: { id: string; name: string } | null; images: { id: string; url: string; alt: string | null }[]; createdAt: Date; updatedAt: Date }, variantCount = 0) {
    return {
      id: p.id,
      name: p.name,
      sku: p.sku,
      price: p.price,
      stock: p.stock,
      lowStockThreshold: p.lowStockThreshold,
      isLowStock: p.stock <= p.lowStockThreshold,
      status: p.status,
      shortDescription: p.shortDescription,
      category: p.category,
      image: p.images[0] ?? null,
      variantCount,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  }

  private async assertCategory(organizationId: string, categoryId: string | undefined | null): Promise<void> {
    if (!categoryId) return;
    const category = await this.prisma.category.findFirst({ where: { id: categoryId, organizationId, deletedAt: null }, select: { id: true } });
    if (!category) throw AppException.badRequest('INVALID_CATEGORY', 'Category not found');
  }

  private assertUniqueVariantSkus(skus: string[]): void {
    if (new Set(skus).size !== skus.length) throw AppException.badRequest('DUPLICATE_VARIANT_SKU', 'Variant SKUs must be unique');
  }

  private async replaceVariants(tx: TxClient, organizationId: string, productId: string, variants: NonNullable<CreateProductDto['variants']>) {
    const keepIds = variants.filter((v) => v.id).map((v) => v.id as string);
    // Soft-delete variants that were removed from the form (only within this product + tenant).
    await tx.productVariant.updateMany({ where: { productId, organizationId, deletedAt: null, ...(keepIds.length ? { id: { notIn: keepIds } } : {}) }, data: { deletedAt: new Date(), isActive: false } });
    for (const v of variants) {
      const attributes = (v.attributes ?? []).filter((a) => a.trim()).map((a) => {
        const [property, ...rest] = a.split(':');
        return { property: property.trim().slice(0, 60), value: rest.join(':').trim().slice(0, 120) || property.trim().slice(0, 60) };
      });
      const name = v.name?.trim() || (v.attributes?.length ? v.attributes.join(' / ').slice(0, 160) : v.sku);
      if (v.id) {
        const existing = await tx.productVariant.findFirst({ where: { id: v.id, productId, organizationId } });
        if (existing) {
          await tx.productVariant.update({ where: { id: v.id }, data: { name, sku: v.sku, price: v.price !== undefined ? BigInt(v.price) : null, stock: v.stock, attributes, isActive: true, deletedAt: null } });
          continue;
        }
      }
      await tx.productVariant.create({ data: { organizationId, productId, name, sku: v.sku, price: v.price !== undefined ? BigInt(v.price) : null, stock: v.stock, attributes } });
    }
  }

  /** Sums active variant stock into the parent product and records the delta as an inventory transaction. */
  private async recomputeVariantStock(tx: TxClient, organizationId: string, productId: string, userId: string, type: InventoryTransactionType, reason: string) {
    const product = await tx.product.findUniqueOrThrow({ where: { id: productId }, select: { stock: true } });
    const agg = await tx.productVariant.aggregate({ where: { productId, organizationId, deletedAt: null }, _sum: { stock: true } });
    const next = agg._sum.stock ?? 0;
    if (next !== product.stock) {
      await tx.product.update({ where: { id: productId }, data: { stock: next } });
      await tx.inventoryTransaction.create({ data: { organizationId, productId, type, quantity: next - product.stock, balanceAfter: next, reason, createdById: userId } });
    }
  }

  private async maybeNotifyLowStock(organizationId: string, productId: string, nextStock: number, previousStock: number): Promise<void> {
    const product = await this.prisma.product.findFirst({ where: { id: productId, organizationId }, select: { name: true, lowStockThreshold: true } });
    if (!product) return;
    if (nextStock <= product.lowStockThreshold && previousStock > product.lowStockThreshold) {
      const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
      const settings = (org?.settings ?? {}) as { notifyOnLowStock?: boolean };
      if (settings.notifyOnLowStock === false) return;
      await this.prisma.notification.create({
        data: { organizationId, type: 'LOW_STOCK', title: 'موجودی محصول کم شد', body: `موجودی «${product.name}» به ${nextStock} رسید (حد هشدار: ${product.lowStockThreshold}).`, link: `/products/${productId}`, metadata: { productId, stock: nextStock } },
      }).catch(() => undefined);
    }
  }

  private rethrowUnique(err: unknown, message: string): never {
    if ((err as { code?: string }).code === 'P2002') {
      const target = String((err as { meta?: { target?: unknown } }).meta?.target ?? '');
      if (target.includes('sku')) throw AppException.conflict('SKU_TAKEN', message);
      throw AppException.conflict('CONFLICT', 'A record with the same unique value already exists');
    }
    throw err;
  }
}
