'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, AlertTriangle, CheckCircle2, Plug, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { EmptyState, ErrorState, PageHeader } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton, TableSkeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import type { Integration, IntegrationProvider, SyncJob } from '@/lib/types';
import { formatDate, formatNumber, formatRelative } from '@/lib/utils';

export default function IntegrationsPage() {
  const { t, locale, activeOrg } = useAuth();
  const qc = useQueryClient();

  const list = useQuery({
    queryKey: ['integrations', activeOrg?.id],
    queryFn: async () => (await api.get<{ providers: IntegrationProvider[]; integrations: Integration[]; health: { connected: number; errored: number; pending: number; queue: { redis: boolean; waiting: number; active: number; failed: number } } }>('/integrations')).data,
    enabled: !!activeOrg,
  });
  const jobs = useQuery({
    queryKey: ['sync-jobs', activeOrg?.id],
    queryFn: async () => (await api.get<SyncJob[]>('/integrations/sync-jobs', { perPage: 8 })).data,
    enabled: !!activeOrg,
    refetchInterval: (q) => (q.state.data ?? []).some((j) => j.status === 'QUEUED' || j.status === 'RUNNING') ? 3000 : false,
  });

  const invalidate = () => { qc.invalidateQueries({ queryKey: ['integrations'] }); qc.invalidateQueries({ queryKey: ['sync-jobs'] }); qc.invalidateQueries({ queryKey: ['sync-logs'] }); };
  const sync = useMutation({
    mutationFn: ({ id, type }: { id: string; type: 'PRODUCTS' | 'ORDERS' | 'FULL' }) => api.post<SyncJob & { queued?: boolean; alreadyRunning?: boolean }>(`/integrations/${id}/sync`, { type }),
    onSuccess: (res) => { toast.success(res.data.alreadyRunning ? 'همگام‌سازی مشابهی هم‌اکنون در حال اجراست' : 'همگام‌سازی در صف قرار گرفت'); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const retry = useMutation({ mutationFn: (jobId: string) => api.post(`/integrations/sync-jobs/${jobId}/retry`), onSuccess: () => { toast.success('در صف قرار گرفت'); invalidate(); }, onError: (e) => toast.error(errorMessage(e)) });
  const cancel = useMutation({ mutationFn: (jobId: string) => api.post(`/integrations/sync-jobs/${jobId}/cancel`), onSuccess: () => { toast.success(t('cancelJob')); invalidate(); }, onError: (e) => toast.error(errorMessage(e)) });

  const integrations = list.data?.integrations ?? [];
  const health = list.data?.health;

  return (
    <div>
      <PageHeader title={t('integrations')} actions={<Button asChild><Link href="/integrations/basalam"><Plug />{t('connectBasalam')}</Link></Button>} />

      {list.isLoading ? <div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-48" /><Skeleton className="h-48 lg:col-span-2" /></div> : null}
      {list.isError ? <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} retryLabel={t('retry')} /> : null}

      {list.data ? (
        <div className="space-y-6">
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="p-5">
              <p className="flex items-center gap-2 text-sm text-muted"><Activity className="h-4 w-4" />{t('integrationHealth')}</p>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div><p className="text-2xl font-semibold text-success">{formatNumber(health!.connected, locale)}</p><p className="text-xs text-muted">متصل</p></div>
                <div><p className="text-2xl font-semibold text-warning">{formatNumber(health!.errored, locale)}</p><p className="text-xs text-muted">خطا</p></div>
                <div><p className="text-2xl font-semibold text-muted">{formatNumber(health!.pending, locale)}</p><p className="text-xs text-muted">در انتظار</p></div>
              </div>
              <div className="mt-4 flex items-center gap-2 text-xs text-muted">{health!.queue.redis ? <CheckCircle2 className="h-3.5 w-3.5 text-success" /> : <XCircle className="h-3.5 w-3.5 text-error" />}صف پردازش (Redis): {health!.queue.redis ? 'فعال' : 'غیرفعال'} · در انتظار {health!.queue.waiting} · در حال اجرا {health!.queue.active} · ناموفق {health!.queue.failed}</div>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle>ارائه‌دهندگان موجود</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                {(list.data.providers ?? []).map((p) => (
                  <div key={p.provider} className="flex items-center justify-between rounded-md border border-border p-3">
                    <div><p className="font-medium">{p.displayName}</p><p className="text-xs text-muted">OAuth: {p.oauthConfigured ? 'پیکربندی شده' : 'پیکربندی نشده'} · توکن شخصی: پشتیبانی می‌شود</p></div>
                    <Button asChild size="sm" variant="outline"><Link href="/integrations/basalam">{t('basalamSetup')}</Link></Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>

          <Card className="p-4">
            <h2 className="mb-3 font-semibold">اتصال‌های فعال</h2>
            {integrations.length === 0 ? <EmptyState title="هنوز اتصالی برقرار نشده است" description="برای همگام‌سازی محصولات و سفارش‌ها، غرفه باسلام خود را متصل کنید." icon={<Plug className="h-5 w-5" />} action={<Button asChild><Link href="/integrations/basalam"><Plug />{t('connectBasalam')}</Link></Button>} /> : (
              <div className="grid gap-4 lg:grid-cols-2">
                {integrations.map((i) => (
                  <Card key={i.id} className="p-4" data-testid={`integration-${i.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div><p className="font-semibold">{i.externalShopName ?? i.name}</p><p className="text-xs text-muted">{i.provider === 'BASALAM' ? 'باسلام' : i.provider} · {i.authMode === 'OAUTH' ? 'OAuth' : 'توکن شخصی'}{i.externalShopId ? ` · غرفه #${i.externalShopId}` : ''}</p></div>
                      <StatusBadge status={i.status} />
                    </div>
                    {i.lastError ? <p className="mt-2 flex items-start gap-1.5 rounded-md bg-error/10 p-2 text-xs text-red-300"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{i.lastError}</p> : null}
                    <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                      <div><dt className="text-muted">{t('lastSync')}</dt><dd className="mt-0.5">{i.lastSyncAt ? formatRelative(i.lastSyncAt, locale) : t('never')}</dd></div>
                      <div><dt className="text-muted">{t('products')}</dt><dd className="mt-0.5">{i.lastProductsSyncAt ? formatRelative(i.lastProductsSyncAt, locale) : '—'}</dd></div>
                      <div><dt className="text-muted">{t('orders')}</dt><dd className="mt-0.5">{i.lastOrdersSyncAt ? formatRelative(i.lastOrdersSyncAt, locale) : '—'}</dd></div>
                    </dl>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => sync.mutate({ id: i.id, type: 'FULL' })} disabled={i.status !== 'CONNECTED' || sync.isPending}><RefreshCw />{t('syncNow')}</Button>
                      <Button size="sm" variant="outline" onClick={() => sync.mutate({ id: i.id, type: 'PRODUCTS' })} disabled={i.status !== 'CONNECTED'}>{t('syncProducts')}</Button>
                      <Button size="sm" variant="outline" onClick={() => sync.mutate({ id: i.id, type: 'ORDERS' })} disabled={i.status !== 'CONNECTED'}>{t('syncOrders')}</Button>
                      <Button asChild size="sm" variant="ghost"><Link href="/integrations/basalam">{t('basalamSetup')}</Link></Button>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-4">
            <h2 className="mb-3 font-semibold">{t('syncHistory')}</h2>
            {jobs.isLoading ? <TableSkeleton rows={4} cols={7} /> : (jobs.data ?? []).length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('noData')}</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>نوع</TableHead><TableHead>{t('status')}</TableHead><TableHead>ایجاد / به‌روزرسانی / بدون تغییر / خطا</TableHead><TableHead>شروع</TableHead><TableHead>پایان</TableHead><TableHead className="text-end">{t('actions')}</TableHead></TableRow></TableHeader>
                <TableBody>{jobs.data!.map((j) => (
                  <TableRow key={j.id}>
                    <TableCell><Badge variant="secondary">{j.type === 'FULL' ? t('syncFull') : j.type === 'PRODUCTS' ? t('products') : t('orders')}</Badge></TableCell>
                    <TableCell><StatusBadge status={j.status} />{j.errorMessage ? <p className="mt-1 max-w-xs truncate text-[11px] text-red-300" title={j.errorMessage}>{j.errorMessage}</p> : null}</TableCell>
                    <TableCell className="ltr-digits text-xs"><span className="text-success">+{j.createdCount}</span> / <span className="text-indigo-300">~{j.updatedCount}</span> / {j.skippedCount} / <span className="text-error">✕{j.failedCount}</span></TableCell>
                    <TableCell className="text-xs text-muted">{j.startedAt ? formatDate(j.startedAt, locale, true) : '—'}</TableCell>
                    <TableCell className="text-xs text-muted">{j.finishedAt ? formatDate(j.finishedAt, locale, true) : '—'}</TableCell>
                    <TableCell><div className="flex justify-end gap-1">
                      {['FAILED', 'PARTIALLY_COMPLETED', 'CANCELLED'].includes(j.status) ? <Button size="sm" variant="outline" onClick={() => retry.mutate(j.id)} loading={retry.isPending}><RotateCcw />{t('retryJob')}</Button> : null}
                      {j.status === 'QUEUED' ? <Button size="sm" variant="outline" onClick={() => cancel.mutate(j.id)} loading={cancel.isPending}>{t('cancelJob')}</Button> : null}
                    </div></TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            )}
          </Card>
        </div>
      ) : null}
    </div>
  );
}

