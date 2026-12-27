import { handleScheduledSyncTick } from './scheduled-sync.processor';

function fakePrisma(integrations: { id: string; organizationId: string; settings: unknown; lastSyncAt: Date | null }[]) {
  let seq = 0;
  const created: Record<string, unknown>[] = [];
  const prisma = {
    integration: { findMany: jest.fn(async () => integrations) },
    syncJob: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => { const row = { id: `job-${++seq}`, ...data }; created.push(row); return row; }),
      update: jest.fn(async () => undefined),
    },
  };
  return { prisma: prisma as never, created };
}

describe('handleScheduledSyncTick', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };

  it('enqueues a FULL sync for due integrations and skips those synced recently or with autoSync off', async () => {
    const { prisma, created } = fakePrisma([
      { id: 'i1', organizationId: 'o1', settings: { autoSync: true, syncIntervalMinutes: 60 }, lastSyncAt: new Date('2026-12-22T10:00:00Z') }, // due (2h ago)
      { id: 'i2', organizationId: 'o1', settings: { autoSync: true, syncIntervalMinutes: 60 }, lastSyncAt: new Date('2026-12-22T11:30:00Z') }, // not due (30m ago)
      { id: 'i3', organizationId: 'o2', settings: { autoSync: false }, lastSyncAt: null }, // disabled
      { id: 'i4', organizationId: 'o2', settings: {}, lastSyncAt: null }, // default: enabled + due (never synced)
    ]);
    const add = jest.fn(async (_name: string, _payload: unknown, _opts: { jobId?: string }) => ({ id: 'bull-1' }));
    const result = await handleScheduledSyncTick({ prisma, syncQueue: { add } as never, logger, now: () => now });
    expect(result).toEqual({ enqueued: 2, skipped: 2 });
    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[0][0]).toBe('sync-full');
    expect(add.mock.calls[0][1]).toMatchObject({ organizationId: 'o1', integrationId: 'i1', type: 'FULL', trigger: 'SCHEDULED' });
    expect(created.map((c) => c.integrationId)).toEqual(['i1', 'i4']);
    expect(created[0]).toMatchObject({ type: 'FULL', trigger: 'SCHEDULED', status: 'QUEUED' });
    expect(String(created[0].idempotencyKey)).toBe('scheduled:i1:2026-12-22T12');
  });

  it('treats a unique-constraint collision (already active job) as skipped rather than failing the tick', async () => {
    const { prisma } = fakePrisma([{ id: 'i1', organizationId: 'o1', settings: { autoSync: true }, lastSyncAt: null }]);
    (prisma as unknown as { syncJob: { create: jest.Mock } }).syncJob.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    const add = jest.fn();
    const result = await handleScheduledSyncTick({ prisma, syncQueue: { add } as never, logger, now: () => now });
    expect(result).toEqual({ enqueued: 0, skipped: 1 });
    expect(add).not.toHaveBeenCalled();
  });

  it('clamps the interval to at least 5 minutes', async () => {
    const { prisma } = fakePrisma([{ id: 'i1', organizationId: 'o1', settings: { autoSync: true, syncIntervalMinutes: 1 }, lastSyncAt: new Date('2026-12-22T11:57:00Z') }]); // 3 minutes ago
    const add = jest.fn();
    const result = await handleScheduledSyncTick({ prisma, syncQueue: { add } as never, logger, now: () => now });
    expect(result).toEqual({ enqueued: 0, skipped: 1 });
  });
});
