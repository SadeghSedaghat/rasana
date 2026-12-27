import { Injectable } from '@nestjs/common';
import { OrderStatus, PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';
import { allowedOrderTransitions, canTransitionOrder, inventoryEffectOnTransition, OrderStatusValue } from '@rasana/shared';
import { AuditService } from '../../common/audit/audit.service';
import { pageArgs, paginated } from '../../common/dto/common.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppException } from '../../common/utils/app-exception';
import { normalizePhone, sanitizePlainText } from '@rasana/shared';
import { IntegrationsService } from '../integrations/integrations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateOrderDto, OrderQueryDto, RecordPaymentDto, UpdateOrderShippingDto, UpdateOrderStatusDto } from './orders.dto';

export interface Actor {
  userId: string;
  email: string;
  ip?: string | null;
  userAgent?: string | null;
  permissions?: string[];
}

type Tx = Prisma.TransactionClient;

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly integrations: IntegrationsService,
  ) {}

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  async list(organizationId: string, query: OrderQueryDto) {
    const { page, perPage, skip, take } = pageArgs(query);
    const where: Prisma.OrderWhereInput = { organizationId };
    if (query.status) where.status = query.status as OrderStatus;
    if (query.paymentStatus) where.paymentStatus = query.paymentStatus as PaymentStatus;
    if (query.source) where.source = query.source as Prisma.EnumOrderSourceFilter['equals'];
    if (query.customerId) where.customerId = query.customerId;
    if (query.from || query.to) {
      where.placedAt = { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) };
    }
    if (query.search) {
      const q = query.search.trim().slice(0, 100);
      where.OR = [
        { orderNumber: { contains: q, mode: 'insensitive' } },
        { externalId: { contains: q, mode: 'insensitive' } },
        { customer: { name: { contains: q, mode: 'insensitive' } } },
        { customer: { phone: { contains: q, mode: 'insensitive' } } },
      ];
    }
    const sortBy = query.sortBy ?? 'placedAt';
    const sortOrder = query.sortOrder ?? 'desc';
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
        skip,
        take,
        include: { customer: { select: { id: true, name: true, phone: true } }, _count: { select: { items: true } } },
      }),
      this.prisma.order.count({ where }),
    ]);
    return paginated(
      rows.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        status: o.status,
        paymentStatus: o.paymentStatus,
        source: o.source,
        externalStatus: o.externalStatus,
        customer: o.customer,
        total: o.total,
        currency: o.currency,
        itemCount: o._count.items,
        placedAt: o.placedAt,
        createdAt: o.createdAt,
      })),
      total,
      page,
      perPage,
    );
  }

  async get(organizationId: string, id: string) {
    const order = await this.prisma.order.findFirst({
      where: { id, organizationId },
      include: {
        customer: { select: { id: true, name: true, phone: true, email: true, city: true } },
        items: { orderBy: { createdAt: 'asc' } },
        payments: { orderBy: { createdAt: 'desc' } },
        statusHistory: { orderBy: { createdAt: 'desc' }, take: 50 },
      },
    });
    if (!order) throw AppException.notFound('ORDER_NOT_FOUND', 'Order not found');
    const [changedBy, productLinks] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: order.statusHistory.map((h) => h.changedById).filter((x): x is string => !!x) } }, select: { id: true, name: true } }),
      this.prisma.product.findMany({ where: { organizationId, id: { in: order.items.map((i) => i.productId).filter((x): x is string => !!x) } }, select: { id: true, deletedAt: true } }),
    ]);
    const userName = new Map(changedBy.map((u) => [u.id, u.name]));
    const deletedProducts = new Set(productLinks.filter((p) => p.deletedAt).map((p) => p.id));
    return {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      paymentStatus: order.paymentStatus,
      source: order.source,
      externalId: order.externalId,
      externalStatus: order.externalStatus,
      subtotal: order.subtotal,
      discountTotal: order.discountTotal,
      shippingTotal: order.shippingTotal,
      taxTotal: order.taxTotal,
      total: order.total,
      amountPaid: order.amountPaid,
      currency: order.currency,
      shippingMethod: order.shippingMethod,
      shippingCity: order.shippingCity,
      shippingAddress: order.shippingAddress,
      trackingCode: order.trackingCode,
      notes: order.notes,
      placedAt: order.placedAt,
      confirmedAt: order.confirmedAt,
      shippedAt: order.shippedAt,
      deliveredAt: order.deliveredAt,
      cancelledAt: order.cancelledAt,
      cancelReason: order.cancelReason,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      metadata: order.metadata,
      customer: order.customer,
      items: order.items.map((i) => ({ id: i.id, productId: i.productId, variantId: i.variantId, name: i.name, sku: i.sku, unitPrice: i.unitPrice, quantity: i.quantity, total: i.total, productDeleted: i.productId ? deletedProducts.has(i.productId) : false })),
      payments: order.payments,
      statusHistory: order.statusHistory.map((h) => ({ id: h.id, fromStatus: h.fromStatus, toStatus: h.toStatus, note: h.note, changedBy: h.changedById ? (userName.get(h.changedById) ?? null) : null, createdAt: h.createdAt })),
      allowedTransitions: allowedOrderTransitions(order.status),
    };
  }

  // -------------------------------------------------------------------------
  // Manual order creation
  // -------------------------------------------------------------------------

  async create(organizationId: string, dto: CreateOrderDto, actor: Actor) {
    // Load products and variants scoped to the tenant. Client-supplied prices are ignored entirely.
    const productIds = Array.from(new Set(dto.items.map((i) => i.productId)));
    const variantIds = Array.from(new Set(dto.items.map((i) => i.variantId).filter((x): x is string => !!x)));
    const products = await this.prisma.product.findMany({ where: { id: { in: productIds }, organizationId, deletedAt: null }, include: { variants: { where: { deletedAt: null } } } });
    if (products.length !== productIds.length) throw AppException.badRequest('INVALID_PRODUCT', 'One or more products were not found');
    const productMap = new Map(products.map((p) => [p.id, p]));
    for (const p of products) if (p.status === 'ARCHIVED') throw AppException.badRequest('PRODUCT_ARCHIVED', `Product "${p.name}" is archived and cannot be ordered`);
    const variants = await this.prisma.productVariant.findMany({ where: { id: { in: variantIds }, organizationId, deletedAt: null } });
    const variantMap = new Map(variants.map((v) => [v.id, v]));

    let customerId = dto.customerId ?? null;
    if (customerId) {
      const customer = await this.prisma.customer.findFirst({ where: { id: customerId, organizationId, deletedAt: null }, select: { id: true } });
      if (!customer) throw AppException.badRequest('INVALID_CUSTOMER', 'Customer not found');
    }

    const lines = dto.items.map((item) => {
      const product = productMap.get(item.productId)!;
      let unitPrice = product.price;
      let sku = product.sku;
      let name = product.name;
      let variantId: string | null = null;
      if (item.variantId) {
        const variant = variantMap.get(item.variantId);
        if (!variant || variant.productId !== product.id) throw AppException.badRequest('INVALID_VARIANT', 'Variant does not belong to the selected product');
        variantId = variant.id;
        unitPrice = variant.price ?? product.price;
        sku = variant.sku;
        name = `${product.name} — ${variant.name}`;
      }
      return { productId: product.id, variantId, name, sku, unitPrice, quantity: item.quantity, total: unitPrice * BigInt(item.quantity), availableStock: item.variantId ? variantMap.get(item.variantId)!.stock : product.stock };
    });

    for (const line of lines) {
      if (line.availableStock < line.quantity) throw AppException.badRequest('INSUFFICIENT_STOCK', `Insufficient stock for "${line.name}" (available: ${line.availableStock})`);
    }

    const subtotal = lines.reduce((s, l) => s + l.total, 0n);
    const shippingTotal = BigInt(dto.shippingTotal ?? 0);
    const discountTotal = BigInt(dto.discountTotal ?? 0);
    if (discountTotal > subtotal) throw AppException.badRequest('INVALID_DISCOUNT', 'Discount cannot exceed the order subtotal');
    const total = subtotal - discountTotal + shippingTotal;
    const confirm = dto.confirm === true;

    // Generate an order number using the per-organization prefix; retry on collision.
    const order = await this.withOrderNumber(organizationId, async (orderNumber) => {
      return this.prisma.$transaction(async (tx) => {
        const created = await tx.order.create({
          data: {
            organizationId,
            orderNumber,
            customerId,
            status: confirm ? 'CONFIRMED' : 'PENDING',
            paymentStatus: dto.paymentMethod === 'CASH_ON_DELIVERY' ? 'UNPAID' : 'UNPAID',
            source: 'MANUAL',
            subtotal,
            discountTotal,
            shippingTotal,
            total,
            amountPaid: 0n,
            shippingMethod: dto.shippingMethod ? sanitizePlainText(dto.shippingMethod, { maxLength: 120 }) : null,
            shippingCity: dto.shippingAddress?.city ? sanitizePlainText(dto.shippingAddress.city, { maxLength: 80 }) : null,
            shippingAddress: dto.shippingAddress ? (sanitizeAddress(dto.shippingAddress) as Prisma.InputJsonValue) : undefined,
            notes: dto.notes ? sanitizePlainText(dto.notes, { maxLength: 1000, multiline: true }) : null,
            placedAt: new Date(),
            confirmedAt: confirm ? new Date() : null,
            createdById: actor.userId,
            items: {
              create: lines.map((l) => ({ organizationId, productId: l.productId, variantId: l.variantId, name: l.name.slice(0, 200), sku: l.sku, unitPrice: l.unitPrice, quantity: l.quantity, total: l.total })),
            },
            statusHistory: { create: { organizationId, toStatus: confirm ? 'CONFIRMED' : 'PENDING', note: 'Manual order created', changedById: actor.userId } },
          },
        });
        if (confirm) {
          for (const l of lines) await this.applyStock(tx, organizationId, l.productId, l.variantId, -l.quantity, 'SALE', `Order ${orderNumber}`, 'Order', created.id, actor.userId);
        }
        return created;
      });
    });

    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'order.created', entityType: 'Order', entityId: order.id, metadata: { orderNumber: order.orderNumber, total: total.toString(), items: lines.length }, ip: actor.ip, userAgent: actor.userAgent });
    await this.notifications.notifyOrg(organizationId, 'ORDER_CREATED', 'سفارش جدید ثبت شد', `سفارش ${order.orderNumber} با مبلغ ${total.toString()} ریال/تومان ایجاد شد.`, `/orders/${order.id}`, { orderId: order.id });
    return this.get(organizationId, order.id);
  }

  // -------------------------------------------------------------------------
  // State machine
  // -------------------------------------------------------------------------

  async updateStatus(organizationId: string, id: string, dto: UpdateOrderStatusDto, actor: Actor) {
    const to = dto.status;
    const order = await this.prisma.order.findFirst({ where: { id, organizationId } });
    if (!order) throw AppException.notFound('ORDER_NOT_FOUND', 'Order not found');
    const from = order.status as OrderStatusValue;
    if (from === to) throw AppException.badRequest('INVALID_TRANSITION', `Order is already ${to}`);
    if (!canTransitionOrder(from, to)) {
      throw AppException.badRequest('INVALID_TRANSITION', `Cannot move an order from ${from} to ${to}`, { from, to, allowed: allowedOrderTransitions(from) });
    }
    if ((to === 'CANCELLED' || to === 'REFUNDED') && !actor.permissions?.includes('orders:cancel') && actor.permissions) {
      throw AppException.forbidden('INSUFFICIENT_PERMISSIONS', 'Cancelling or refunding orders requires the orders:cancel permission');
    }
    if (to === 'REFUNDED' && order.paymentStatus !== 'PAID') {
      throw AppException.badRequest('REFUND_REQUIRES_PAYMENT', 'Only paid orders can be refunded');
    }
    const trackingCode = dto.trackingCode ? sanitizePlainText(dto.trackingCode, { maxLength: 100 }) : undefined;
    const shippingMethod = dto.shippingMethod ? sanitizePlainText(dto.shippingMethod, { maxLength: 60 }) : undefined;

    // Marketplace orders: push the transition to the provider first, so local state never diverges silently.
    let remoteNote: string | null = null;
    if (order.source !== 'MANUAL' && order.externalId && (to === 'CONFIRMED' || to === 'SHIPPED')) {
      try {
        const push = await this.integrations.pushOrderStatus(organizationId, order.id, to, { trackingCode: trackingCode ?? order.trackingCode ?? undefined, shippingMethod });
        remoteNote = push.pushed ? `Marketplace updated (${to})` : `Not pushed to marketplace: ${push.reason}`;
      } catch (err) {
        const message = (err as Error).message || 'Marketplace rejected the update';
        throw AppException.badRequest('MARKETPLACE_SYNC_FAILED', `Could not update the order on the marketplace: ${message}`);
      }
    }

    const effect = inventoryEffectOnTransition(from, to);
    const now = new Date();
    const note = dto.note ? sanitizePlainText(dto.note, { maxLength: 500 }) : null;

    try {
      await this.prisma.$transaction(async (tx) => {
        // Optimistic concurrency: only the first writer that still sees `from` succeeds.
        const updated = await tx.order.updateMany({
          where: { id: order.id, organizationId, status: from },
          data: {
            status: to,
            ...(to === 'CONFIRMED' ? { confirmedAt: now } : {}),
            ...(to === 'PROCESSING' ? { confirmedAt: order.confirmedAt ?? now } : {}),
            ...(to === 'SHIPPED' ? { shippedAt: now, ...(trackingCode ? { trackingCode } : {}), ...(shippingMethod ? { shippingMethod } : {}) } : {}),
            ...(to === 'DELIVERED' ? { deliveredAt: now } : {}),
            ...(to === 'CANCELLED' ? { cancelledAt: now, cancelReason: note ?? 'Cancelled' } : {}),
          },
        });
        if (updated.count !== 1) throw AppException.conflict('CONCURRENT_UPDATE', 'The order was modified by another request. Reload and try again.');
        await tx.orderStatusHistory.create({ data: { organizationId, orderId: order.id, fromStatus: from, toStatus: to, note: note ?? remoteNote, changedById: actor.userId } });

        if (effect) {
          const items = await tx.orderItem.findMany({ where: { orderId: order.id, organizationId } });
          for (const item of items) {
            if (!item.productId) continue;
            await this.applyStock(tx, organizationId, item.productId, item.variantId, effect === 'decrement' ? -item.quantity : item.quantity, effect === 'decrement' ? 'SALE' : 'ORDER_CANCELLED', `Order ${order.orderNumber} → ${to}`, 'Order', order.id, actor.userId);
          }
        }
        // Refund: mark payments refunded and restore payment status. Delivered → REFUNDED is allowed by the state machine.
        if (to === 'REFUNDED') {
          await tx.payment.updateMany({ where: { orderId: order.id, organizationId, status: 'PAID' }, data: { status: 'REFUNDED' } });
          await tx.order.update({ where: { id: order.id }, data: { paymentStatus: 'REFUNDED' } });
        }
        if (to === 'CANCELLED' && order.paymentStatus === 'PAID') {
          await tx.payment.updateMany({ where: { orderId: order.id, organizationId, status: 'PAID' }, data: { status: 'REFUNDED' } });
          await tx.order.update({ where: { id: order.id }, data: { paymentStatus: 'REFUNDED' } });
        }
      });
    } catch (err) {
      if (err instanceof AppException) throw err;
      if (String((err as Error).message).includes('INSUFFICIENT_STOCK')) throw err;
      throw err;
    }

    if (order.customerId) await this.recomputeCustomerStats(organizationId, order.customerId);
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'order.status_changed', entityType: 'Order', entityId: order.id, metadata: { from, to, orderNumber: order.orderNumber, ...(trackingCode ? { trackingCode } : {}) }, ip: actor.ip, userAgent: actor.userAgent });
    await this.notifications.notifyOrg(organizationId, 'ORDER_STATUS_CHANGED', 'وضعیت سفارش تغییر کرد', `سفارش ${order.orderNumber} از ${from} به ${to} منتقل شد.`, `/orders/${order.id}`, { orderId: order.id, from, to });
    return this.get(organizationId, order.id);
  }

  async updateShipping(organizationId: string, id: string, dto: UpdateOrderShippingDto, actor: Actor) {
    const order = await this.prisma.order.findFirst({ where: { id, organizationId }, select: { id: true, status: true, shippingAddress: true } });
    if (!order) throw AppException.notFound('ORDER_NOT_FOUND', 'Order not found');
    if (['CANCELLED', 'REFUNDED', 'DELIVERED'].includes(order.status)) throw AppException.badRequest('ORDER_LOCKED', 'Shipping details cannot be edited for completed orders');
    const data: Prisma.OrderUpdateInput = {};
    if (dto.shippingMethod !== undefined) data.shippingMethod = sanitizePlainText(dto.shippingMethod, { maxLength: 120 }) || null;
    if (dto.trackingCode !== undefined) data.trackingCode = sanitizePlainText(dto.trackingCode, { maxLength: 100 }) || null;
    if (dto.notes !== undefined) data.notes = sanitizePlainText(dto.notes, { maxLength: 1000, multiline: true }) || null;
    if (dto.shippingAddress !== undefined) {
      const merged = { ...((order.shippingAddress as Record<string, unknown>) ?? {}), ...sanitizeAddress(dto.shippingAddress) };
      data.shippingAddress = merged as Prisma.InputJsonValue;
      data.shippingCity = typeof merged.city === 'string' && merged.city ? merged.city.slice(0, 80) : null;
    }
    await this.prisma.order.update({ where: { id }, data });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'order.shipping_updated', entityType: 'Order', entityId: id, metadata: { fields: Object.keys(dto) }, ip: actor.ip, userAgent: actor.userAgent });
    return this.get(organizationId, id);
  }

  async recordPayment(organizationId: string, id: string, dto: RecordPaymentDto, actor: Actor) {
    const order = await this.prisma.order.findFirst({ where: { id, organizationId } });
    if (!order) throw AppException.notFound('ORDER_NOT_FOUND', 'Order not found');
    if (order.status === 'CANCELLED') throw AppException.badRequest('ORDER_CANCELLED', 'Cannot record a payment for a cancelled order');
    if (order.paymentStatus === 'REFUNDED') throw AppException.badRequest('ORDER_REFUNDED', 'Order has been refunded');
    const amount = BigInt(dto.amount);
    const remaining = order.total - order.amountPaid;
    if (remaining <= 0n) throw AppException.badRequest('ORDER_ALREADY_PAID', 'This order is already fully paid');
    if (amount > remaining) throw AppException.badRequest('AMOUNT_EXCEEDS_BALANCE', `Payment exceeds the remaining balance (${remaining.toString()})`);

    const newPaid = order.amountPaid + amount;
    const fullyPaid = newPaid >= order.total;
    await this.prisma.$transaction([
      this.prisma.payment.create({ data: { organizationId, orderId: order.id, amount, method: dto.method as PaymentMethod, status: 'PAID', reference: dto.reference ? sanitizePlainText(dto.reference, { maxLength: 120 }) : null, paidAt: new Date(), createdById: actor.userId } }),
      this.prisma.order.update({ where: { id: order.id }, data: { amountPaid: newPaid, paymentStatus: fullyPaid ? 'PAID' : order.paymentStatus } }),
    ]);
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'payment.recorded', entityType: 'Order', entityId: order.id, metadata: { amount: amount.toString(), method: dto.method, fullyPaid }, ip: actor.ip, userAgent: actor.userAgent });
    return this.get(organizationId, order.id);
  }

  async recomputeCustomerStats(organizationId: string, customerId: string): Promise<void> {
    const agg = await this.prisma.order.aggregate({
      where: { organizationId, customerId, status: { notIn: ['CANCELLED', 'REFUNDED'] } },
      _sum: { total: true },
      _count: { _all: true },
      _max: { placedAt: true },
    });
    await this.prisma.customer.update({ where: { id: customerId }, data: { totalSpent: agg._sum.total ?? 0n, orderCount: agg._count._all, lastOrderAt: agg._max.placedAt ?? null } });
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private async applyStock(tx: Tx, organizationId: string, productId: string, variantId: string | null, delta: number, type: 'SALE' | 'ORDER_CANCELLED' | 'RETURN', reason: string, refType: string, refId: string, userId: string) {
    const product = await tx.product.findFirst({ where: { id: productId, organizationId } });
    if (!product) return;
    // Parent product stock always mirrors the total (sum of variants for variant products).
    if (product.stock + delta < 0) throw AppException.badRequest('INSUFFICIENT_STOCK', `Insufficient stock for ${product.name} (available: ${product.stock})`);
    if (variantId) {
      const variant = await tx.productVariant.findFirst({ where: { id: variantId, organizationId } });
      if (!variant) throw AppException.badRequest('INVALID_VARIANT', 'Order variant no longer exists');
      if (variant.stock + delta < 0) throw AppException.badRequest('INSUFFICIENT_STOCK', `Insufficient stock for variant ${variant.sku} (available: ${variant.stock})`);
      await tx.productVariant.update({ where: { id: variantId }, data: { stock: variant.stock + delta } });
    }
    const balanceAfter = product.stock + delta;
    await tx.product.update({ where: { id: productId }, data: { stock: balanceAfter } });
    await tx.inventoryTransaction.create({ data: { organizationId, productId, variantId, type, quantity: delta, balanceAfter, reason, referenceType: refType, referenceId: refId, createdById: userId } });
  }

  private async withOrderNumber(organizationId: string, fn: (orderNumber: string) => Promise<{ id: string; orderNumber: string }>) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const org = await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { settings: true } });
      const prefix = (org?.settings as { orderPrefix?: string } | null)?.orderPrefix || 'RSN';
      const orderNumber = `${prefix}-${Date.now().toString(36).toUpperCase()}${attempt ? `-${attempt}` : ''}`;
      try {
        return await fn(orderNumber);
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002' && attempt < 4) continue;
        throw err;
      }
    }
    throw AppException.conflict('ORDER_NUMBER_GENERATION_FAILED', 'Could not allocate a unique order number');
  }
}

function sanitizeAddress(addr: { name?: string; phone?: string; city?: string; address?: string; postalCode?: string }): Record<string, string | null> {
  return {
    name: addr.name ? sanitizePlainText(addr.name, { maxLength: 120 }) : null,
    phone: normalizePhone(addr.phone) ?? null,
    city: addr.city ? sanitizePlainText(addr.city, { maxLength: 80 }) : null,
    address: addr.address ? sanitizePlainText(addr.address, { maxLength: 400 }) : null,
    postalCode: addr.postalCode ? sanitizePlainText(addr.postalCode, { maxLength: 20 }) : null,
  };
}
