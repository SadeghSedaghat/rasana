import { Injectable } from '@nestjs/common';
import { randomToken, slugify } from '@rasana/shared';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppException } from '../../common/utils/app-exception';
import { CreateCategoryDto, UpdateCategoryDto } from './categories.dto';

@Injectable()
export class CategoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(organizationId: string) {
    const rows = await this.prisma.category.findMany({
      where: { organizationId, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { products: { where: { deletedAt: null } } } } },
    });
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      description: c.description,
      parentId: c.parentId,
      sortOrder: c.sortOrder,
      externalId: c.externalId,
      externalProvider: c.externalProvider,
      productCount: c._count.products,
      createdAt: c.createdAt,
    }));
  }

  async create(organizationId: string, dto: CreateCategoryDto) {
    let slug = dto.slug || slugify(dto.name) || `cat-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    if (!slug) slug = `cat-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    const exists = await this.prisma.category.findUnique({ where: { organizationId_slug: { organizationId, slug } }, select: { id: true, deletedAt: true } });
    if (exists) {
      if (dto.slug) throw AppException.conflict('SLUG_TAKEN', 'A category with this slug already exists');
      slug = `${slug}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    }
    if (dto.parentId) {
      const parent = await this.prisma.category.findFirst({ where: { id: dto.parentId, organizationId, deletedAt: null }, select: { id: true } });
      if (!parent) throw AppException.badRequest('INVALID_PARENT', 'Parent category not found');
    }
    return this.prisma.category.create({
      data: { organizationId, name: dto.name, slug, description: dto.description ?? null, parentId: dto.parentId ?? null, sortOrder: dto.sortOrder ?? 0 },
      select: { id: true, name: true, slug: true, description: true, parentId: true, sortOrder: true, createdAt: true },
    });
  }

  async update(organizationId: string, id: string, dto: UpdateCategoryDto) {
    const category = await this.prisma.category.findFirst({ where: { id, organizationId, deletedAt: null } });
    if (!category) throw AppException.notFound('CATEGORY_NOT_FOUND', 'Category not found');
    if (dto.parentId !== undefined && dto.parentId !== null) {
      if (dto.parentId === id) throw AppException.badRequest('INVALID_PARENT', 'A category cannot be its own parent');
      const parent = await this.prisma.category.findFirst({ where: { id: dto.parentId, organizationId, deletedAt: null }, select: { id: true, parentId: true } });
      if (!parent) throw AppException.badRequest('INVALID_PARENT', 'Parent category not found');
      // Walk up the chain to prevent cycles.
      let cursor: string | null = parent.parentId;
      let guard = 0;
      while (cursor && guard++ < 50) {
        if (cursor === id) throw AppException.badRequest('INVALID_PARENT', 'This would create a category cycle');
        const next: { parentId: string | null } | null = await this.prisma.category.findFirst({ where: { id: cursor, organizationId }, select: { parentId: true } });
        cursor = next?.parentId ?? null;
      }
    }
    return this.prisma.category.update({
      where: { id },
      data: { name: dto.name, description: dto.description, parentId: dto.parentId, sortOrder: dto.sortOrder },
      select: { id: true, name: true, slug: true, description: true, parentId: true, sortOrder: true, updatedAt: true },
    });
  }

  async remove(organizationId: string, id: string) {
    const category = await this.prisma.category.findFirst({ where: { id, organizationId, deletedAt: null } });
    if (!category) throw AppException.notFound('CATEGORY_NOT_FOUND', 'Category not found');
    const products = await this.prisma.product.count({ where: { organizationId, categoryId: id, deletedAt: null } });
    if (products > 0) throw AppException.conflict('CATEGORY_IN_USE', `This category still has ${products} product(s). Move them first.`);
    await this.prisma.category.update({ where: { id }, data: { deletedAt: new Date() } });
    return { deleted: true };
  }
}
