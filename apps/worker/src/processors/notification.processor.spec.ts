import { NotificationProcessor } from './notification.processor';

function setup(notification: Record<string, unknown> | null, smtpUrl?: string) {
  const prisma = {
    notification: { findFirst: jest.fn(async () => notification), update: jest.fn(async () => undefined) },
    user: { findMany: jest.fn(async () => [{ email: 'a@example.test', name: 'A' }]) },
  };
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const processor = new NotificationProcessor({ prisma: prisma as never, logger, smtpUrl, mailFrom: 'Rasana <no-reply@rasana.local>', appUrl: 'http://localhost:3000' });
  return { processor, prisma, logger };
}

const job = (data: Record<string, unknown>) => ({ data }) as never;

describe('NotificationProcessor', () => {
  it('skips notifications that no longer exist or were already delivered', async () => {
    const missing = setup(null);
    expect(await missing.processor.process(job({ notificationId: 'n1', organizationId: 'o1' }))).toEqual({ delivered: 0 });
    const done = setup({ id: 'n1', organizationId: 'o1', userId: null, title: 'T', body: 'B', link: null, metadata: { emailDeliveredAt: '2026-01-01T00:00:00Z' } });
    expect(await done.processor.process(job({ notificationId: 'n1', organizationId: 'o1' }))).toEqual({ delivered: 0 });
    expect(done.prisma.user.findMany).not.toHaveBeenCalled();
  });

  it('marks the notification delivered when no SMTP transport is configured (in-app only)', async () => {
    const { processor, prisma } = setup({ id: 'n1', organizationId: 'o1', userId: null, title: 'T', body: 'B', link: '/orders', metadata: {} });
    expect(await processor.process(job({ notificationId: 'n1', organizationId: 'o1' }))).toEqual({ delivered: 0 });
    expect(prisma.notification.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'n1' } }));
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
});
