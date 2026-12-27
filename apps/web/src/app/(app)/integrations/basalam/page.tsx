'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, ExternalLink, KeyRound, Link2, PlugZap, RefreshCw, RotateCcw, ShieldCheck, Unplug, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { ConfirmDialog, ErrorState, PageHeader } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton, TableSkeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import type { Integration, IntegrationProvider, SyncJob, SyncLog } from '@/lib/types';
import { formatDate, formatRelative } from '@/lib/utils';

export default function BasalamSetupPage() {
  const { t, locale, activeOrg } = useAuth();
  const qc = useQueryClient();
  const [token, setToken] = useState('');
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [intervalMinutes, setIntervalMinutes] = useState('60');
  const [autoSync, setAutoSync] = useState(true);
  const [jobFilter, setJobFilter] = useState<string | null>(null);

  const list = useQuery({
    queryKey: ['integrations', activeOrg?.id],
    queryFn: async () => (await api.get<{ providers: IntegrationProvider[]; integrations: Integration[] }>('/integrations')).data,
    enabled: !!activeOrg,
  });
  const integration = (list.data?.integrations ?? []).find((i) => i.provider === 'BASALAM') ?? null;
  const provider = (list.data?.providers ?? []).find((p) => p.provider === 'BASALAM') ?? null;

  useEffect(() => {
    if (integration) {
      setAutoSync(integration.settings?.autoSync !== false);
      setIntervalMinutes(String(integration.settings?.syncIntervalMinutes ?? 60));
    }
  }, [integration?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const detail = useQuery({
    queryKey: ['integration-detail', activeOrg?.id, integration?.id],
    queryFn: async () => (await api.get<Integration & { capabilities: NonNullable<Integration['capabilities']> }>(`/integrations/${integration!.id}`)).data,
    enabled: !!integration && integration.status !== 'DISCONNECTED',
  });
  const jobs = useQuery({
    queryKey: ['sync-jobs', activeOrg?.id, 'basalam', integration?.id],
    queryFn: async () => (await api.get<SyncJob[]>('/integrations/sync-jobs', { integrationId: integration!.id, perPage: 15 })).data,
    enabled: !!integration && integration.status !== 'DISCONNECTED',
    refetchInterval: (q) => (q.state.data ?? []).some((j) => j.status === 'QUEUED' || j.status === 'RUNNING') ? 3000 : false,
  });
  const logs = useQuery({
    queryKey: ['sync-logs', activeOrg?.id, jobFilter, integration?.id],
    queryFn: async () => (await api.get<SyncLog[]>('/integrations/sync-logs', { integrationId: integration!.id, syncJobId: jobFilter ?? undefined, perPage: 30 })).data,
    enabled: !!integration && integration.status !== 'DISCONNECTED',
    refetchInterval: (q) => (jobs.data ?? []).some((j) => j.status === 'QUEUED' || j.status === 'RUNNING') ? 4000 : false,
  });

  const refreshAll = () => { qc.invalidateQueries({ queryKey: ['integrations'] }); qc.invalidateQueries({ queryKey: ['integration-detail'] }); qc.invalidateQueries({ queryKey: ['sync-jobs'] }); qc.invalidateQueries({ queryKey: ['sync-logs'] }); qc.invalidateQueries({ queryKey: ['products-list'] }); qc.invalidateQueries({ queryKey: ['orders'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };

  const connectToken = useMutation({
    mutationFn: () => api.post<Integration>('/integrations/basalam/connect-token', { token: token.trim() }),
    onSuccess: () => { toast.success(t('connectionSuccess')); setToken(''); refreshAll(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const startOAuth = useMutation({
    mutationFn: () => api.post<{ authorizationUrl: string; state: string }>('/integrations/basalam/oauth/start'),
    onSuccess: (res) => { window.location.assign(res.data.authorizationUrl); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; account?: { displayName: string; shopName?: string }; error?: string }>(`/integrations/${integration!.id}/test`),
    onSuccess: (res) => { if (res.data.ok) toast.success(`اتصال برقرار است: ${res.data.account?.shopName ?? res.data.account?.displayName}`); else toast.error(`اتصال ناموفق: ${res.data.error}`); refreshAll(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const sync = useMutation({
    mutationFn: (type: 'PRODUCTS' | 'ORDERS' | 'FULL') => api.post<SyncJob & { alreadyRunning?: boolean }>(`/integrations/${integration!.id}/sync`, { type }),
    onSuccess: (res) => { toast.success(res.data.alreadyRunning ? 'همگام‌سازی مشابهی هم‌اکنون در حال اجراست' : 'همگام‌سازی در صف قرار گرفت'); refreshAll(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const retry = useMutation({ mutationFn: (jobId: string) => api.post(`/integrations/sync-jobs/${jobId}/retry`), onSuccess: () => { toast.success('در صف قرار گرفت'); refreshAll(); }, onError: (e) => toast.error(errorMessage(e)) });
  const cancel = useMutation({ mutationFn: (jobId: string) => api.post(`/integrations/sync-jobs/${jobId}/cancel`), onSuccess: () => { toast.success(t('cancelJob')); refreshAll(); }, onError: (e) => toast.error(errorMessage(e)) });
  const saveSettings = useMutation({
    mutationFn: () => api.patch(`/integrations/${integration!.id}/settings`, { autoSync, syncIntervalMinutes: Number(intervalMinutes) }),
    onSuccess: () => { toast.success(t('saved')); refreshAll(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => api.delete(`/integrations/${integration!.id}`),
    onSuccess: () => { toast.success('اتصال قطع شد'); setConfirmDisconnect(false); refreshAll(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const connected = integration?.status === 'CONNECTED';
  const capabilities = detail.data?.capabilities ?? provider?.capabilities ?? null;

  return (
    <div>
      <PageHeader title={t('basalamSetup')} description={t('basalamSubtitle')} actions={<Button asChild variant="outline"><Link href="/integrations">{t('back')}</Link></Button>} />

      {list.isLoading ? <div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-64 lg:col-span-2" /><Skeleton className="h-64" /></div> : null}
      {list.isError ? <ErrorState message={errorMessage(list.error)} onRetry={() => list.refetch()} retryLabel={t('retry')} /> : null}

      {list.data ? (
        <div className="space-y-6">
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle className="flex items-center justify-between gap-2"><span className="flex items-center gap-2"><PlugZap className="h-5 w-5 text-primary" />{integration && integration.status !== 'DISCONNECTED' ? 'اتصال باسلام' : t('connectBasalam')}</span>{integration ? <StatusBadge status={integration.status} /> : null}</CardTitle>
                <CardDescription>باسلام دو روش احراز هویت رسمی دارد: جریان Authorization Code (OAuth2) برای برنامه‌های عمومی، و توکن دسترسی شخصی (PAT).</CardDescription>
              </CardHeader>
              <CardContent>
                {integration && connected ? (
                  <div className="space-y-4" data-testid="basalam-connected">
                    <div className="grid gap-3 rounded-lg border border-success/30 bg-success/5 p-4 sm:grid-cols-2">
                      <Info label={t('shop')} value={integration.externalShopName ?? '—'} />
                      <Info label="شناسه غرفه" value={integration.externalShopId ?? '—'} ltr />
                      <Info label="روش اتصال" value={integration.authMode === 'OAUTH' ? 'OAuth2 (Authorization Code)' : 'توکن دسترسی شخصی (PAT)'} />
                      <Info label={t('connectedAt')} value={integration.connectedAt ? formatDate(integration.connectedAt, locale, true) : '—'} />
                      <Info label={t('lastSync')} value={integration.lastSyncAt ? formatRelative(integration.lastSyncAt, locale) : t('never')} />
                      <Info label="انقضای توکن" value={integration.credential?.expiresAt ? formatDate(integration.credential.expiresAt, locale) : 'بدون انقضا (PAT)'} />
                    </div>
                    {integration.lastError ? <p className="flex items-start gap-2 rounded-md border border-error/30 bg-error/10 p-3 text-sm text-red-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{integration.lastError}</p> : null}
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => sync.mutate('FULL')} loading={sync.isPending} data-testid="sync-full"><RefreshCw />{t('syncFull')}</Button>
                      <Button variant="outline" onClick={() => sync.mutate('PRODUCTS')} disabled={sync.isPending}>{t('syncProducts')}</Button>
                      <Button variant="outline" onClick={() => sync.mutate('ORDERS')} disabled={sync.isPending}>{t('syncOrders')}</Button>
                      <Button variant="outline" onClick={() => test.mutate()} loading={test.isPending}><ShieldCheck />{t('testConnection')}</Button>
                      <Button variant="ghost" className="text-error hover:bg-error/10 hover:text-error" onClick={() => setConfirmDisconnect(true)} data-testid="disconnect"><Unplug />{t('disconnect')}</Button>
                    </div>
                    <div className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-2">
                      <div className="flex items-center justify-between gap-3"><div><p className="text-sm font-medium">{t('autoSync')}</p><p className="text-xs text-muted">همگام‌سازی زمان‌بندی‌شده توسط worker</p></div><Switch checked={autoSync} onCheckedChange={setAutoSync} aria-label={t('autoSync')} /></div>
                      <div className="flex items-end gap-2"><div className="flex-1"><Label htmlFor="sync-interval" className="mb-1.5 block text-xs">{t('syncInterval')}</Label><Input id="sync-interval" dir="ltr" type="number" min={5} max={1440} value={intervalMinutes} onChange={(e) => setIntervalMinutes(e.target.value)} /></div><Button variant="secondary" onClick={() => saveSettings.mutate()} loading={saveSettings.isPending}>{t('save')}</Button></div>
                    </div>
                  </div>
                ) : (
                  <Tabs defaultValue="token">
                    <TabsList className="grid w-full grid-cols-2"><TabsTrigger value="token"><KeyRound className="h-3.5 w-3.5" />{t('personalToken')}</TabsTrigger><TabsTrigger value="oauth"><Link2 className="h-3.5 w-3.5" />OAuth2</TabsTrigger></TabsList>
                    <TabsContent value="token">
                      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (token.trim().length < 20) { toast.error('توکن معتبر وارد کنید'); return; } connectToken.mutate(); }}>
                        <div className="space-y-1.5">
                          <Label htmlFor="pat">{t('personalToken')}</Label>
                          <Input id="pat" type="password" dir="ltr" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Basalam personal access token" aria-describedby="pat-help" data-testid="pat-input" />
                          <p id="pat-help" className="text-xs text-muted">{t('tokenHelp')}</p>
                        </div>
                        <Button type="submit" loading={connectToken.isPending} data-testid="connect-token"><KeyRound />{t('connectWithToken')}</Button>
                        <p className="text-xs text-muted">توکن در پنل توسعه‌دهندگان باسلام (بخش توکن‌های دسترسی شخصی) با دسترسی‌های <span className="ltr-digits">vendor.product.read, vendor.product.write, vendor.parcel.read, vendor.parcel.write, vendor.profile.read</span> ساخته می‌شود.</p>
                      </form>
                    </TabsContent>
                    <TabsContent value="oauth">
                      <div className="space-y-3">
                        {provider && !provider.oauthConfigured ? <p className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-amber-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{t('oauthNotConfigured')}</p> : null}
                        <p className="text-sm text-muted">{t('tokenHelpOAuth')}</p>
                        <Button onClick={() => startOAuth.mutate()} loading={startOAuth.isPending} disabled={!provider?.oauthConfigured} data-testid="connect-oauth"><ExternalLink />{t('connectWithOAuth')}</Button>
                        <p className="text-xs text-muted">در این جریان، پارامتر <span className="font-mono">state</span> به‌صورت تصادفی تولید و سمت سرور نگهداری می‌شود؛ تبادل کد با توکن فقط در سرور انجام می‌شود. باسلام PKCE را مستند نکرده و ارسال نمی‌شود.</p>
                      </div>
                    </TabsContent>
                  </Tabs>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" />{t('supportedCapabilities')}</CardTitle></CardHeader>
              <CardContent>
                {capabilities ? (
                  <ul className="space-y-2 text-sm">
                    {capabilities.notes.map((n, i) => (
                      <li key={i} className="flex items-start gap-2">{n.supported ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-error" />}<div><p className="font-medium">{n.feature} <Badge variant={n.supported ? 'success' : 'destructive'} className="ms-1">{n.supported ? 'پشتیبانی می‌شود' : 'پشتیبانی نمی‌شود'}</Badge></p><p className="mt-0.5 text-xs leading-5 text-muted">{n.detail}</p></div></li>
                    ))}
                  </ul>
                ) : <Skeleton className="h-40 w-full" />}
              </CardContent>
            </Card>
          </div>

          {integration && integration.status !== 'DISCONNECTED' ? (
            <div className="grid gap-4 xl:grid-cols-2">
              <Card className="p-4">
                <h2 className="mb-3 font-semibold">{t('syncHistory')}</h2>
                {jobs.isLoading ? <TableSkeleton rows={4} cols={5} /> : (jobs.data ?? []).length === 0 ? <p className="py-6 text-center text-sm text-muted">هنوز همگام‌سازی‌ای انجام نشده است.</p> : (
                  <Table>
                    <TableHeader><TableRow><TableHead>نوع</TableHead><TableHead>{t('status')}</TableHead><TableHead>نتیجه</TableHead><TableHead>زمان</TableHead><TableHead className="text-end">{t('actions')}</TableHead></TableRow></TableHeader>
                    <TableBody>{jobs.data!.map((j) => (
                      <TableRow key={j.id} className={jobFilter === j.id ? 'bg-primary/10' : undefined}>
                        <TableCell><Badge variant="secondary">{j.type === 'FULL' ? t('syncFull') : j.type === 'PRODUCTS' ? t('products') : t('orders')}</Badge><p className="mt-1 text-[11px] text-muted">{j.trigger === 'MANUAL' ? 'دستی' : j.trigger === 'SCHEDULED' ? 'زمان‌بندی‌شده' : j.trigger}</p></TableCell>
                        <TableCell><StatusBadge status={j.status} />{j.errorMessage ? <p className="mt-1 max-w-[180px] truncate text-[11px] text-red-300" title={j.errorMessage}>{j.errorMessage}</p> : null}</TableCell>
                        <TableCell className="ltr-digits text-xs"><span className="text-success">+{j.createdCount}</span> / <span className="text-indigo-300">~{j.updatedCount}</span> / {j.skippedCount} / <span className="text-error">✕{j.failedCount}</span></TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted">{j.finishedAt ? formatRelative(j.finishedAt, locale) : j.startedAt ? 'در حال اجرا' : 'در صف'}</TableCell>
                        <TableCell><div className="flex justify-end gap-1">
                          <Button size="sm" variant="ghost" onClick={() => setJobFilter(jobFilter === j.id ? null : j.id)}>{jobFilter === j.id ? 'همه لاگ‌ها' : 'لاگ‌ها'}</Button>
                          {['FAILED', 'PARTIALLY_COMPLETED', 'CANCELLED'].includes(j.status) ? <Button size="icon" variant="ghost" aria-label={t('retryJob')} onClick={() => retry.mutate(j.id)}><RotateCcw /></Button> : null}
                          {j.status === 'QUEUED' ? <Button size="sm" variant="ghost" onClick={() => cancel.mutate(j.id)}>{t('cancelJob')}</Button> : null}
                        </div></TableCell>
                      </TableRow>
                    ))}</TableBody>
                  </Table>
                )}
              </Card>
              <Card className="p-4">
                <h2 className="mb-3 flex items-center justify-between font-semibold">{t('syncLogs')}{jobFilter ? <Button size="sm" variant="ghost" onClick={() => setJobFilter(null)}>{t('clear')}</Button> : null}</h2>
                {logs.isLoading ? <TableSkeleton rows={4} cols={3} /> : (logs.data ?? []).length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('noData')}</p> : (
                  <div className="max-h-[420px] space-y-1.5 overflow-y-auto pe-1">
                    {logs.data!.map((l) => (
                      <div key={l.id} className="rounded-md border border-border bg-background p-2.5 text-xs">
                        <div className="flex items-center gap-2"><Badge variant={l.level === 'ERROR' ? 'destructive' : l.level === 'WARN' ? 'warning' : 'secondary'}>{l.level}</Badge><span className="text-muted">{formatDate(l.createdAt, locale, true)}</span></div>
                        <p className="mt-1 leading-5">{l.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>
          ) : null}
        </div>
      ) : null}

      {confirmDisconnect && integration ? (
        <ConfirmDialog
          title={t('disconnect')}
          description="با قطع اتصال، توکن‌های ذخیره‌شده به‌صورت محلی حذف می‌شوند. توجه: باسلام endpoint ابطال توکن مستند نکرده است؛ برای ابطال کامل دسترسی، از حساب باسلام خود اقدام کنید. محصولات و سفارش‌های همگام‌شده حذف نمی‌شوند."
          confirmLabel={t('yesDisconnect')}
          onCancel={() => setConfirmDisconnect(false)}
          onConfirm={() => disconnect.mutate()}
          loading={disconnect.isPending}
        />
      ) : null}
    </div>
  );
}

function Info({ label, value, ltr }: { label: string; value: string; ltr?: boolean }) {
  return <div><p className="text-xs text-muted">{label}</p><p className={`mt-0.5 text-sm font-medium ${ltr ? 'ltr-digits' : ''}`}>{value}</p></div>;
}
