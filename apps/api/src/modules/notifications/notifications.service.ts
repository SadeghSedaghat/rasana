import { Injectable } from '@nestjs/common';
import { NotificationType, Prisma } from '@prisma/client';
import { pageArgs, paginated } from '../../common/dto/common.dto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QueueService } from '../../common/queue/queue.service';
import { AppException } from '../../common/utils/app-exception';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
  ) {}

  /** Creates an organization-wide notification and schedules (best-effort) delivery. */
  async notifyOrg(organizationId: string, type: NotificationType, title: string, body: string, link?: string | null, metadata: Record<string, unknown> = {}, userId?: string | null): Promise<void> {
    try {
      const notification = await this.prisma.notification.create({
        data: { organizationId, userId: userId ?? null, type, title: title.slice(0, 200), body: body.slice(0, 1000), link: link ?? null, metadata: metadata as Prisma.InputJsonValue },
      });
      await this.queue.enqueueNotification(notification.id, organizationId, !userId);
    } catch {
      /* notifications must never break the primary operation */
    }
  }

  async list(organizationId: string, userId: string, query: { page?: number; perPage?: number; unread?: string; type?: string }) {
    const { page, perPage, skip, take } = pageArgs(query);
    // A user sees organization-wide notifications (userId = null) and their own.
    const where: Prisma.NotificationWhereInput = { organizationId, OR: [{ userId: null }, { userId }] };
    if (query.unread === 'true') where.readAt = null;
    if (query.type) where.type = query.type as NotificationType;
    const [rows, total, unreadCount] = await this.prisma.$transaction([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { organizationId, OR: [{ userId: null }, { userId }], readAt: null } }),
    ]);
    const result = paginated(rows.map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, link: n.link, read: !!n.readAt, readAt: n.readAt, createdAt: n.createdAt })), total, page, perPage);
    // Keep exactly { items, meta } so the response interceptor flattens it to data[] + meta.
    return { items: result.items, meta: { ...result.meta, unreadCount } };
  }

  async markRead(organizationId: string, userId: string, id: string) {
    const result = await this.prisma.notification.updateMany({ where: { id, organizationId, OR: [{ userId: null }, { userId }], readAt: null }, data: { readAt: new Date() } });
    const exists = await this.prisma.notification.findFirst({ where: { id, organizationId, OR: [{ userId: null }, { userId }] }, select: { id: true, readAt: true } });
    if (!exists) throw AppException.notFound('NOTIFICATION_NOT_FOUND', 'Notification not found');
    void result;
    return { id: exists.id, read: true, readAt: exists.readAt };
  }

  async markAllRead(organizationId: string, userId: string) {
    const result = await this.prisma.notification.updateMany({ where: { organizationId, OR: [{ userId: null }, { userId }], readAt: null }, data: { readAt: new Date() } });
    return { updated: result.count };
  }
}
