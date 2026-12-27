import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { normalizePhone, sanitizePlainText } from '@rasana/shared';
import { AuditService } from '../../common/audit/audit.service';
import { pageArgs, paginated } from '../../common/dto/common.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppException } from '../../common/utils/app-exception';
import { CreateCustomerDto, CustomerQueryDto, UpdateCustomerDto } from './customers.dto';

export interface Actor {
  userId: string;
  email: string;
  ip?: string | null;
  userAgent?: string | null;
}

@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(organizationId: string, query: CustomerQueryDto) {
    const { page, perPage, skip, take } = pageArgs(query);
    const where: Prisma.CustomerWhereInput = { organizationId, deletedAt: null };
    if (query.search) {
      const q = query.search.trim().slice(0, 100);
      where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }, { email: { contains: q, mode: 'insensitive' } }, { city: { contains: q, mode: 'insensitive' } }];
    }
    const sortBy = query.sortBy ?? 'createdAt';
    const sortOrder = query.sortOrder ?? 'desc';
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.customer.findMany({ where, orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }], skip, take }),
      this.prisma.customer.count({ where }),
    ]);
    return paginated(
      rows.map((c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email, city: c.city, province: c.province, totalSpent: c.totalSpent, orderCount: c.orderCount, lastOrderAt: c.lastOrderAt, externalSource: c.externalSource, createdAt: c.createdAt })),
      total,
      page,
      perPage,
    );
  }

  async get(organizationId: string, id: string) {
    const customer = await this.prisma.customer.findFirst({ where: { id, organizationId, deletedAt: null } });
    if (!customer) throw AppException.notFound('CUSTOMER_NOT_FOUND', 'Customer not found');
    const [orders, agg] = await Promise.all([
      this.prisma.order.findMany({ where: { organizationId, customerId: id }, orderBy: { placedAt: 'desc' }, take: 20, select: { id: true, orderNumber: true, status: true, paymentStatus: true, total: true, placedAt: true, source: true, _count: { select: { items: true } } } }),
      this.prisma.order.aggregate({ where: { organizationId, customerId: id, status: { notIn: ['CANCELLED', 'REFUNDED'] } }, _avg: { total: true }, _max: { total: true } }),
    ]);
    return {
      id: customer.id,
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
      address: customer.address,
      city: customer.city,
      province: customer.province,
      postalCode: customer.postalCode,
      notes: customer.notes,
      externalSource: customer.externalSource,
      totalSpent: customer.totalSpent,
      orderCount: customer.orderCount,
      averageOrderValue: agg._avg.total ? BigInt(Math.round(Number(agg._avg.total))) : 0n,
      largestOrder: agg._max.total ?? 0n,
      lastOrderAt: customer.lastOrderAt,
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
      recentOrders: orders.map((o) => ({ id: o.id, orderNumber: o.orderNumber, status: o.status, paymentStatus: o.paymentStatus, total: o.total, placedAt: o.placedAt, source: o.source, itemCount: o._count.items })),
    };
  }

  async create(organizationId: string, dto: CreateCustomerDto, actor: Actor) {
    const phone = dto.phone ? normalizePhone(dto.phone) : null;
    if (dto.phone && !phone) throw AppException.badRequest('INVALID_PHONE', 'Phone number is invalid');
    if (phone) {
      const existing = await this.prisma.customer.findFirst({ where: { organizationId, phone, deletedAt: null }, select: { id: true } });
      if (existing) throw AppException.conflict('PHONE_TAKEN', 'A customer with this phone number already exists');
    }
    try {
      const customer = await this.prisma.customer.create({
        data: {
          organizationId,
          name: dto.name,
          phone,
          email: dto.email ?? null,
          address: dto.address ? sanitizePlainText(dto.address, { maxLength: 400 }) : null,
          city: dto.city ? sanitizePlainText(dto.city, { maxLength: 80 }) : null,
          province: dto.province ? sanitizePlainText(dto.province, { maxLength: 80 }) : null,
          postalCode: dto.postalCode ? sanitizePlainText(dto.postalCode, { maxLength: 20 }) : null,
          notes: dto.notes ? sanitizePlainText(dto.notes, { maxLength: 1000, multiline: true }) : null,
        },
      });
      await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'customer.created', entityType: 'Customer', entityId: customer.id, metadata: { name: customer.name }, ip: actor.ip, userAgent: actor.userAgent });
      return this.get(organizationId, customer.id);
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw AppException.conflict('PHONE_TAKEN', 'A customer with this phone number already exists');
      throw err;
    }
  }

  async update(organizationId: string, id: string, dto: UpdateCustomerDto, actor: Actor) {
    const existing = await this.prisma.customer.findFirst({ where: { id, organizationId, deletedAt: null } });
    if (!existing) throw AppException.notFound('CUSTOMER_NOT_FOUND', 'Customer not found');
    const data: Prisma.CustomerUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.phone !== undefined) {
      const phone = dto.phone ? normalizePhone(dto.phone) : null;
      if (dto.phone && !phone) throw AppException.badRequest('INVALID_PHONE', 'Phone number is invalid');
      data.phone = phone;
    }
    if (dto.email !== undefined) data.email = dto.email ?? null;
    if (dto.address !== undefined) data.address = dto.address ? sanitizePlainText(dto.address, { maxLength: 400 }) : null;
    if (dto.city !== undefined) data.city = dto.city ? sanitizePlainText(dto.city, { maxLength: 80 }) : null;
    if (dto.province !== undefined) data.province = dto.province ? sanitizePlainText(dto.province, { maxLength: 80 }) : null;
    if (dto.postalCode !== undefined) data.postalCode = dto.postalCode ? sanitizePlainText(dto.postalCode, { maxLength: 20 }) : null;
    if (dto.notes !== undefined) data.notes = dto.notes ? sanitizePlainText(dto.notes, { maxLength: 1000, multiline: true }) : null;
    try {
      await this.prisma.customer.update({ where: { id }, data });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') throw AppException.conflict('PHONE_TAKEN', 'A customer with this phone number already exists');
      throw err;
    }
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'customer.updated', entityType: 'Customer', entityId: id, metadata: { fields: Object.keys(dto) }, ip: actor.ip, userAgent: actor.userAgent });
    return this.get(organizationId, id);
  }

  async remove(organizationId: string, id: string, actor: Actor) {
    const existing = await this.prisma.customer.findFirst({ where: { id, organizationId, deletedAt: null }, select: { id: true, name: true } });
    if (!existing) throw AppException.notFound('CUSTOMER_NOT_FOUND', 'Customer not found');
    await this.prisma.customer.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'customer.deleted', entityType: 'Customer', entityId: id, metadata: { name: existing.name }, ip: actor.ip, userAgent: actor.userAgent });
    return { deleted: true };
  }
}
