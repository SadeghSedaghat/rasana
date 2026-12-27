import type { Job } from 'bullmq';
import type { PrismaClient } from '@prisma/client';
import { DeliverNotificationPayload, LoggerLike } from '@rasana/shared';
import { createTransport, Transporter } from 'nodemailer';

export interface NotificationProcessorDeps {
  prisma: PrismaClient;
  logger: LoggerLike;
  smtpUrl?: string;
  mailFrom: string;
  appUrl: string;
}

/**
 * Delivers notifications created by the API. In-app delivery is the database row itself;
 * when SMTP is configured, members with an email address also receive an email.
 * Jobs are idempotent: the `emailDeliveredAt` marker in metadata prevents duplicate sends.
 */
export class NotificationProcessor {
  private transporter: Transporter | null = null;

  constructor(private readonly deps: NotificationProcessorDeps) {
    if (deps.smtpUrl) {
      this.transporter = createTransport(deps.smtpUrl);
    }
  }

  async process(job: Job<DeliverNotificationPayload>): Promise<{ delivered: number }> {
    const { notificationId, organizationId } = job.data;
    const notification = await this.deps.prisma.notification.findFirst({ where: { id: notificationId, organizationId } });
    if (!notification) {
      this.deps.logger.warn({ notificationId }, 'Notification no longer exists — skipping');
      return { delivered: 0 };
    }
    const metadata = (notification.metadata && typeof notification.metadata === 'object' ? notification.metadata : {}) as Record<string, unknown>;
    if (metadata.emailDeliveredAt) return { delivered: 0 };

    let delivered = 0;
    if (this.transporter) {
      const recipients = await this.deps.prisma.user.findMany({
        where: notification.userId
          ? { id: notification.userId, isActive: true }
          : { isActive: true, memberships: { some: { organizationId, status: 'ACTIVE', deletedAt: null } } },
        select: { email: true, name: true },
        take: 200,
      });
      for (const recipient of recipients) {
        try {
          await this.transporter.sendMail({
            from: this.deps.mailFrom,
            to: recipient.email,
            subject: notification.title,
            text: `${notification.body}${notification.link ? `\n\n${this.deps.appUrl}${notification.link}` : ''}`,
          });
          delivered += 1;
        } catch (err) {
          this.deps.logger.warn({ err: (err as Error).message, notificationId }, 'Email delivery failed for recipient');
        }
      }
    }
    await this.deps.prisma.notification.update({
      where: { id: notification.id },
      data: { metadata: { ...metadata, emailDeliveredAt: new Date().toISOString(), emailRecipients: delivered } },
    });
    return { delivered };
  }
}
