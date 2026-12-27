'use client';

import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, Boxes, CheckCircle2, Clock, DollarSign, Plug, ShoppingCart, Users } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '@/components/providers';
import { ErrorState, KpiSkeleton, PageHeader } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import type { DashboardData, OrderStatus } from '@/lib/types';
import { formatDate, formatMoney, formatNumber, formatRelative, percentDelta } from '@/lib/utils';

const STATUS_COLORS: Record<OrderStatus, string> = { PENDING: '#F59E0B', CONFIRMED: '#6366F1', PROCESSING: '#818CF8', SHIPPED: '#38BDF8', DELIVERED: '#22C55E', CANCELLED: '#EF4444', REFUNDED: '#A1A1AA' };

type Preset = '7d' | '30d' | '90d' | 'custom';

function rangeFor(preset: Preset, customFrom: string, customTo: string): { from?: string; to?: string } {
  if (preset === 'custom') return { from: customFrom || undefined, to: customTo || undefined };
  const days = preset === '7d' ? 7 : preset === '90d' ? 90 : 30;
  const to = new Date();
  const from = new Date(to.getTime() - (days - 1) * 24 * 3600 * 1000);
  return { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10) };
}

export default function DashboardPage() {
  const { t, locale, activeOrg } = useAuth();
  const [preset, setPreset] = useState<Preset>('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const range = rangeFor(preset, customFrom, customTo);
  const query = useQuery({
    queryKey: ['dashboard', activeOrg?.id, range.from, range.to],
    queryFn: async () => (await api.get<DashboardData>('/dashboard', range)).data,
    enabled: !!activeOrg,
  });

  const data = query.data;
  const currency = (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT';

  return (
    <div>
      <PageHeader
        title={t('dashboard')}
        description={activeOrg ? `${activeOrg.name}` : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Date filter">
            {(['7d', '30d', '90d'] as Preset[]).map((p) => (
              <Button key={p} size="sm" variant={preset === p ? 'default' : 'outline'} onClick={() => setPreset(p)} data-testid={`range-${p}`}>{p === '7d' ? t('last7') : p === '30d' ? t('last30') : t('last90')}</Button>
            ))}
            <Button size="sm" variant={preset === 'custom' ? 'default' : 'outline'} onClick={() => setPreset('custom')}>{t('customRange')}</Button>
            {preset === 'custom' ? (
              <div className="flex items-center gap-1.5">
                <input type="date" aria-label={t('from')} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground" />
                <span className="text-xs text-muted">—</span>
                <input type="date" aria-label={t('to')} value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground" />
              </div>
            ) : null}
          </div>
        }
      />

      {query.isLoading ? <KpiSkeleton /> : null}
      {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} retryLabel={t('retry')} /> : null}

      {data ? (
        <div className="space-y-6">
          {/* KPIs */}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiCard title={t('totalRevenue')} value={formatMoney(data.kpis.revenue.value, currency, locale)} icon={<DollarSign className="h-4 w-4" />} delta={percentDelta(data.kpis.revenue.value, data.kpis.revenue.previous)} hint={`${formatNumber(data.kpis.revenue.count, locale)} ${t('orders')}`} testId="kpi-revenue" />
            <KpiCard title={t('totalOrders')} value={formatNumber(data.kpis.orders.value, locale)} icon={<ShoppingCart className="h-4 w-4" />} delta={percentDelta(data.kpis.orders.value, data.kpis.orders.previous)} hint={`${t('pendingOrders')}: ${formatNumber(data.kpis.pendingOrders, locale)}`} testId="kpi-orders" />
            <KpiCard title={t('avgOrderValue')} value={formatMoney(data.kpis.averageOrderValue.value, currency, locale)} icon={<BarChart3 className="h-4 w-4" />} delta={percentDelta(data.kpis.averageOrderValue.value, data.kpis.averageOrderValue.previous)} testId="kpi-aov" />
            <KpiCard title={t('totalProducts')} value={formatNumber(data.kpis.products.value, locale)} icon={<Boxes className="h-4 w-4" />} hint={`${formatNumber(data.kpis.products.active, locale)} ${t('active')} · ${formatNumber(data.kpis.products.lowStock, locale)} ${t('lowStock')}`} testId="kpi-products" />
            <KpiCard title={t('totalCustomers')} value={formatNumber(data.kpis.customers.value, locale)} icon={<Users className="h-4 w-4" />} delta={percentDelta(data.kpis.customers.value, data.kpis.customers.previous)} hint={t('newCustomers')} testId="kpi-customers" />
            <KpiCard title={t('pendingOrders')} value={formatNumber(data.kpis.pendingOrders, locale)} icon={<Clock className="h-4 w-4" />} hint={<Link href="/orders?status=PENDING" className="text-primary hover:underline">{t('viewAll')}</Link>} testId="kpi-pending" />
            <KpiCard title={t('lowStock')} value={formatNumber(data.kpis.products.lowStock, locale)} icon={<AlertTriangle className="h-4 w-4 text-warning" />} hint={<Link href="/products?lowStock=true" className="text-primary hover:underline">{t('viewAll')}</Link>} testId="kpi-lowstock" />
            <KpiCard title={t('inventoryValue')} value={formatMoney(data.kpis.inventoryValue, currency, locale)} icon={<Boxes className="h-4 w-4" />} testId="kpi-inventory" />
          </div>

          {/* Charts */}
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader><CardTitle>{t('revenueChart')}</CardTitle></CardHeader>
              <CardContent className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.revenueSeries.map((d) => ({ ...d, revenueNum: Number(d.revenue) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#6366F1" stopOpacity={0.45} /><stop offset="95%" stopColor="#6366F1" stopOpacity={0} /></linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272A" vertical={false} />
                    <XAxis dataKey="date" tick={{ fill: '#A1A1AA', fontSize: 11 }} tickFormatter={(v: string) => formatDate(v, locale).replace(/^[^ ]+ /, '')} minTickGap={24} stroke="#27272A" />
                    <YAxis tick={{ fill: '#A1A1AA', fontSize: 11 }} tickFormatter={(v: number) => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(v)} stroke="#27272A" width={52} />
                    <ChartTooltip contentStyle={{ background: '#18181B', border: '1px solid #27272A', borderRadius: 8, fontSize: 12 }} labelFormatter={(v) => formatDate(String(v), locale)} formatter={(value, name) => [name === 'revenueNum' ? formatMoney(Number(value), currency, locale) : formatNumber(Number(value), locale), name === 'revenueNum' ? t('totalRevenue') : t('totalOrders')]} />
                    <Area type="monotone" dataKey="revenueNum" stroke="#6366F1" strokeWidth={2} fill="url(#revGrad)" name="revenueNum" />
                  </AreaChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle>{t('orderStatus')}</CardTitle></CardHeader>
              <CardContent>
                {data.statusDistribution.length === 0 ? <p className="py-12 text-center text-sm text-muted">{t('noData')}</p> : (
                  <>
                    <div className="h-[190px]">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie data={data.statusDistribution} dataKey="count" nameKey="status" innerRadius={52} outerRadius={80} paddingAngle={3} stroke="none">
                            {data.statusDistribution.map((s) => <Cell key={s.status} fill={STATUS_COLORS[s.status]} />)}
                          </Pie>
                          <ChartTooltip contentStyle={{ background: '#18181B', border: '1px solid #27272A', borderRadius: 8, fontSize: 12 }} formatter={(value, _n, item) => [formatNumber(Number(value), locale), item?.payload?.status]} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                      {data.statusDistribution.map((s) => (
                        <li key={s.status} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: STATUS_COLORS[s.status] }} /><span className="flex-1 text-muted">{STATUS_COLORS[s.status] ? <StatusBadge status={s.status} /> : s.status}</span><span className="ltr-digits font-medium">{formatNumber(s.count, locale)}</span></li>
                      ))}
                    </ul>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Lists */}
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="flex-row items-center justify-between"><CardTitle>{t('recentOrders')}</CardTitle><Button asChild variant="ghost" size="sm"><Link href="/orders">{t('viewAll')}</Link></Button></CardHeader>
              <CardContent className="space-y-1">
                {data.recentOrders.length === 0 ? <p className="py-8 text-center text-sm text-muted">{t('noData')}</p> : data.recentOrders.map((o) => (
                  <Link key={o.id} href={`/orders/${o.id}`} className="flex items-center gap-3 rounded-md px-2 py-2.5 transition-colors hover:bg-surface-2">
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium"><span className="ltr-digits">{o.orderNumber}</span> · <span className="text-muted">{o.customer?.name ?? '—'}</span></p><p className="text-xs text-muted">{formatRelative(o.placedAt, locale)}</p></div>
                    <StatusBadge status={o.status} />
                    <span className="ltr-digits w-28 text-end text-sm font-medium">{formatMoney(o.total, currency, locale)}</span>
                  </Link>
                ))}
              </CardContent>
            </Card>

            <div className="space-y-4">
              <Card>
                <CardHeader className="flex-row items-center justify-between"><CardTitle>{t('integrationHealth')}</CardTitle><Button asChild variant="ghost" size="sm"><Link href="/integrations">{t('viewAll')}</Link></Button></CardHeader>
                <CardContent className="space-y-2">
                  {data.integrations.length === 0 ? (
                    <div className="flex items-center justify-between rounded-md border border-dashed border-border p-3 text-sm"><span className="text-muted">هنوز اتصالی برقرار نشده</span><Button asChild size="sm" variant="outline"><Link href="/integrations/basalam"><Plug className="h-3.5 w-3.5" />{t('connectBasalam')}</Link></Button></div>
                  ) : data.integrations.map((i) => (
                    <div key={i.id} className="flex items-center gap-3 rounded-md border border-border p-3">
                      {i.status === 'CONNECTED' ? <CheckCircle2 className="h-4 w-4 text-success" /> : <AlertTriangle className="h-4 w-4 text-warning" />}
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{i.shopName ?? i.name}</p><p className="text-xs text-muted">{t('lastSync')}: {i.lastSyncAt ? formatRelative(i.lastSyncAt, locale) : t('never')}</p></div>
                      <StatusBadge status={i.status} />
                    </div>
                  ))}
                </CardContent>
              </Card>
              <Card>
                <CardHeader><CardTitle>{t('recentActivity')}</CardTitle></CardHeader>
                <CardContent>
                  {data.recentActivity.length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('noData')}</p> : (
                    <ol className="relative space-y-3 border-s border-border ps-4">
                      {data.recentActivity.map((a) => (
                        <li key={a.id} className="relative"><span className="absolute -start-[21px] top-1.5 h-2 w-2 rounded-full bg-primary" /><p className="text-xs font-medium"><Badge variant="secondary" className="me-1.5 font-mono text-[10px]">{a.action}</Badge>{a.actorEmail ?? ''}</p><p className="mt-0.5 text-[11px] text-muted">{formatRelative(a.createdAt, locale)}</p></li>
                      ))}
                    </ol>
                  )}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function KpiCard({ title, value, icon, delta, hint, testId }: { title: string; value: string; icon: React.ReactNode; delta?: number | null; hint?: React.ReactNode; testId?: string }) {
  return (
    <Card className="p-5 transition-colors hover:border-border-light" data-testid={testId}>
      <div className="flex items-center justify-between text-sm text-muted"><span>{title}</span><span className="flex h-8 w-8 items-center justify-center rounded-md bg-surface-2 text-indigo-300">{icon}</span></div>
      <p className="ltr-digits mt-2 text-2xl font-semibold tracking-tight text-foreground">{value}</p>
      <div className="mt-1 flex items-center gap-2 text-xs text-muted">
        {delta !== null && delta !== undefined ? <span className={delta >= 0 ? 'inline-flex items-center gap-0.5 text-success' : 'inline-flex items-center gap-0.5 text-error'}>{delta >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}{Math.abs(delta)}%</span> : null}
        {hint ? <span className="truncate">{hint}</span> : null}
      </div>
    </Card>
  );
}

void Skeleton;
