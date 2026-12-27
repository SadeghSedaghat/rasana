'use client';
import { useQuery } from '@tanstack/react-query';
import { Boxes, RefreshCw, TrendingUp, Users } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, ResponsiveContainer, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '@/components/providers';
import { ErrorState, KpiSkeleton, PageHeader } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton, TableSkeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';
import { formatDate, formatMoney, formatNumber } from '@/lib/utils';

const CHANNEL_COLORS = ['#6366F1', '#22C55E', '#F59E0B', '#38BDF8', '#EF4444'];

export default function AnalyticsPage() {
  const { t, locale, activeOrg } = useAuth();
  const [range, setRange] = useState('30d');
  const [granularity, setGranularity] = useState('day');
  const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
  const to = new Date();
  const from = new Date(to.getTime() - (days - 1) * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const q = { from, to: to.toISOString().slice(0, 10) };
  const currency = (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT';

  const revenue = useQuery({ queryKey: ['analytics-revenue', activeOrg?.id, range, granularity], queryFn: async () => (await api.get<{ bucket: string; revenue: string; orders: number; cancelled: number }[]>('/analytics/revenue', { ...q, granularity })).data, enabled: !!activeOrg });
  const products = useQuery({ queryKey: ['analytics-products', activeOrg?.id, range], queryFn: async () => (await api.get<{ productId: string | null; name: string; sku: string | null; units: number; revenue: string }[]>('/analytics/products', { ...q, limit: 10 })).data, enabled: !!activeOrg });
  const customers = useQuery({ queryKey: ['analytics-customers', activeOrg?.id, range], queryFn: async () => (await api.get<{ totalCustomers: number; newCustomers: number; activeCustomers: number; returningCustomers: number; repeatCustomers: number; repeatRate: number; topCustomers: { id: string; name: string; phone: string | null; orders: number; spent: string }[] }>('/analytics/customers', q)).data, enabled: !!activeOrg });
  const inventory = useQuery({ queryKey: ['analytics-inventory', activeOrg?.id], queryFn: async () => (await api.get<{ totalProducts: number; activeProducts: number; lowStockCount: number; outOfStockCount: number; inventoryValue: string; lowStock: { id: string; name: string; sku: string; stock: number; threshold: number }[]; slowMovers: { id: string; name: string; sku: string; stock: number }[] }>('/analytics/inventory')).data, enabled: !!activeOrg });
  const channels = useQuery({ queryKey: ['analytics-channels', activeOrg?.id, range], queryFn: async () => (await api.get<{ source: string; orders: number; total: string }[]>('/analytics/channels', q)).data, enabled: !!activeOrg });

  const refreshAnalytics = async () => {
    try { await api.post('/jobs/analytics/refresh'); toast.success('به‌روزرسانی تجمیع تحلیل‌ها در صف قرار گرفت'); } catch (e) { toast.error(errorMessage(e)); }
  };

  return (
    <div>
      <PageHeader
        title={t('analytics')}
        actions={
          <>
            <Select value={range} onValueChange={setRange}><SelectTrigger className="w-36" aria-label="range"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="7d">{t('last7')}</SelectItem><SelectItem value="30d">{t('last30')}</SelectItem><SelectItem value="90d">{t('last90')}</SelectItem></SelectContent></Select>
            <Button variant="outline" onClick={refreshAnalytics}><RefreshCw />به‌روزرسانی تجمیع</Button>
          </>
        }
      />
      <div className="space-y-6">
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><TrendingUp className="h-4 w-4" />{t('revenueOverTime')}</CardTitle>
              <div className="flex gap-1">{(['day', 'week', 'month'] as const).map((g) => <Button key={g} size="sm" variant={granularity === g ? 'default' : 'ghost'} onClick={() => setGranularity(g)}>{g === 'day' ? t('daily') : g === 'week' ? t('weekly') : t('monthly')}</Button>)}</div>
            </CardHeader>
            <CardContent className="h-[320px]">
              {revenue.isLoading ? <Skeleton className="h-full w-full" /> : revenue.isError ? <ErrorState message={errorMessage(revenue.error)} onRetry={() => revenue.refetch()} /> : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={(revenue.data ?? []).map((r) => ({ ...r, revenueNum: Number(r.revenue) }))}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272A" vertical={false} />
                    <XAxis dataKey="bucket" tick={{ fill: '#A1A1AA', fontSize: 11 }} tickFormatter={(v: string) => formatDate(v, locale).replace(/^[^ ]+ /, '')} stroke="#27272A" />
                    <YAxis tick={{ fill: '#A1A1AA', fontSize: 11 }} tickFormatter={(v: number) => new Intl.NumberFormat('en-US', { notation: 'compact' }).format(v)} stroke="#27272A" width={52} />
                    <ChartTooltip contentStyle={{ background: '#18181B', border: '1px solid #27272A', borderRadius: 8, fontSize: 12 }} labelFormatter={(v) => formatDate(String(v), locale)} formatter={(value, name) => [name === 'revenueNum' ? formatMoney(Number(value), currency, locale) : formatNumber(Number(value), locale), name === 'revenueNum' ? t('totalRevenue') : t('orderTrends')]} />
                    <Bar dataKey="revenueNum" fill="#6366F1" radius={[4, 4, 0, 0]} name="revenueNum" />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{t('orderTrends')}</CardTitle></CardHeader>
            <CardContent className="h-[320px]">
              {revenue.isLoading ? <Skeleton className="h-full w-full" /> : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={revenue.data ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272A" vertical={false} />
                    <XAxis dataKey="bucket" tick={{ fill: '#A1A1AA', fontSize: 11 }} tickFormatter={(v: string) => formatDate(v, locale).replace(/^[^ ]+ /, '')} stroke="#27272A" />
                    <YAxis tick={{ fill: '#A1A1AA', fontSize: 11 }} stroke="#27272A" width={36} allowDecimals={false} />
                    <ChartTooltip contentStyle={{ background: '#18181B', border: '1px solid #27272A', borderRadius: 8, fontSize: 12 }} labelFormatter={(v) => formatDate(String(v), locale)} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line type="monotone" dataKey="orders" name="سفارش‌ها" stroke="#22C55E" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="cancelled" name="لغو/مسترد" stroke="#EF4444" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>{t('bestSellers')}</CardTitle></CardHeader>
            <CardContent>
              {products.isLoading ? <TableSkeleton rows={5} cols={4} /> : products.isError ? <ErrorState message={errorMessage(products.error)} onRetry={() => products.refetch()} /> : (products.data ?? []).length === 0 ? <p className="py-8 text-center text-sm text-muted">{t('noData')}</p> : (
                <Table><TableHeader><TableRow><TableHead>#</TableHead><TableHead>محصول</TableHead><TableHead>{t('sku')}</TableHead><TableHead>{t('unitsSold')}</TableHead><TableHead className="text-end">درآمد</TableHead></TableRow></TableHeader>
                  <TableBody>{products.data!.map((p, i) => (
                    <TableRow key={`${p.productId}-${i}`}><TableCell className="text-muted">{formatNumber(i + 1, locale)}</TableCell><TableCell>{p.productId ? <Link href={`/products/${p.productId}`} className="font-medium text-primary hover:underline">{p.name}</Link> : p.name}</TableCell><TableCell className="ltr-digits font-mono text-xs">{p.sku ?? '—'}</TableCell><TableCell>{formatNumber(p.units, locale)}</TableCell><TableCell className="ltr-digits text-end font-medium">{formatMoney(p.revenue, currency, locale)}</TableCell></TableRow>
                  ))}</TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{t('channelSales')}</CardTitle></CardHeader>
            <CardContent>
              {channels.isLoading ? <Skeleton className="h-52 w-full" /> : (channels.data ?? []).length === 0 ? <p className="py-8 text-center text-sm text-muted">{t('noData')}</p> : (
                <div className="space-y-3">
                  {(channels.data ?? []).map((c, i) => {
                    const totalRev = channels.data!.reduce((s, x) => s + Number(x.total), 0) || 1;
                    const pct = Math.round((Number(c.total) / totalRev) * 100);
                    return (
                      <div key={c.source}><div className="mb-1 flex justify-between text-sm"><span>{statusLabel(c.source, locale)} <span className="text-xs text-muted">({formatNumber(c.orders, locale)} سفارش)</span></span><span className="ltr-digits">{formatMoney(c.total, currency, locale)}</span></div>
                        <div className="h-2 overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: CHANNEL_COLORS[i % CHANNEL_COLORS.length] }} /></div></div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div>
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><Users className="h-4 w-4 text-primary" />{t('customerStats')}</h2>
          {customers.isLoading ? <KpiSkeleton /> : customers.isError ? <ErrorState message={errorMessage(customers.error)} onRetry={() => customers.refetch()} /> : customers.data ? (
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="grid grid-cols-2 gap-4 lg:col-span-1">
                <MiniStat label={t('newCustomers')} value={formatNumber(customers.data.newCustomers, locale)} />
                <MiniStat label={t('activeCustomers')} value={formatNumber(customers.data.activeCustomers, locale)} />
                <MiniStat label={t('returningCustomers')} value={formatNumber(customers.data.returningCustomers, locale)} />
                <MiniStat label={t('repeatRate')} value={`${customers.data.repeatRate}%`} />
              </div>
              <Card className="lg:col-span-2">
                <CardHeader><CardTitle>{t('topCustomers')}</CardTitle></CardHeader>
                <CardContent>
                  {customers.data.topCustomers.length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('noData')}</p> : (
                    <Table><TableHeader><TableRow><TableHead>{t('customer')}</TableHead><TableHead>{t('orderCount')}</TableHead><TableHead className="text-end">{t('totalSpent')}</TableHead></TableRow></TableHeader>
                      <TableBody>{customers.data.topCustomers.map((c) => <TableRow key={c.id}><TableCell><Link href={`/customers/${c.id}`} className="text-primary hover:underline">{c.name}</Link></TableCell><TableCell>{formatNumber(c.orders, locale)}</TableCell><TableCell className="ltr-digits text-end">{formatMoney(c.spent, currency, locale)}</TableCell></TableRow>)}</TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </div>
          ) : null}
        </div>

        <div>
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><Boxes className="h-4 w-4 text-primary" />{t('inventoryInsights')}</h2>
          {inventory.isLoading ? <KpiSkeleton /> : inventory.isError ? <ErrorState message={errorMessage(inventory.error)} onRetry={() => inventory.refetch()} /> : inventory.data ? (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <MiniStat label={t('inventoryValue')} value={formatMoney(inventory.data.inventoryValue, currency, locale)} />
                <MiniStat label={t('active')} value={formatNumber(inventory.data.activeProducts, locale)} />
                <MiniStat label={t('lowStock')} value={formatNumber(inventory.data.lowStockCount, locale)} tone="warning" />
                <MiniStat label={t('outOfStock')} value={formatNumber(inventory.data.outOfStockCount, locale)} tone="error" />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card><CardHeader><CardTitle>{t('lowStock')}</CardTitle></CardHeader><CardContent>{inventory.data.lowStock.length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('noData')}</p> : (
                  <Table><TableHeader><TableRow><TableHead>محصول</TableHead><TableHead>{t('stock')}</TableHead><TableHead>{t('lowStockThreshold')}</TableHead></TableRow></TableHeader><TableBody>{inventory.data.lowStock.map((p) => <TableRow key={p.id}><TableCell><Link href={`/products/${p.id}`} className="text-primary hover:underline">{p.name}</Link></TableCell><TableCell><Badge variant={p.stock <= 0 ? 'destructive' : 'warning'}>{formatNumber(p.stock, locale)}</Badge></TableCell><TableCell>{formatNumber(p.threshold, locale)}</TableCell></TableRow>)}</TableBody></Table>
                )}</CardContent></Card>
                <Card><CardHeader><CardTitle>{t('slowMovers')}</CardTitle></CardHeader><CardContent>{inventory.data.slowMovers.length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('noData')}</p> : (
                  <Table><TableHeader><TableRow><TableHead>محصول</TableHead><TableHead>{t('sku')}</TableHead><TableHead>{t('stock')}</TableHead></TableRow></TableHeader><TableBody>{inventory.data.slowMovers.map((p) => <TableRow key={p.id}><TableCell><Link href={`/products/${p.id}`} className="text-primary hover:underline">{p.name}</Link></TableCell><TableCell className="ltr-digits font-mono text-xs">{p.sku}</TableCell><TableCell>{formatNumber(p.stock, locale)}</TableCell></TableRow>)}</TableBody></Table>
                )}</CardContent></Card>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function MiniStat({ label, value, tone }: { label: string; value: string; tone?: 'warning' | 'error' }) {
  return <Card className="p-4"><p className="text-xs text-muted">{label}</p><p className={`ltr-digits mt-1 text-lg font-semibold ${tone === 'warning' ? 'text-warning' : tone === 'error' ? 'text-error' : ''}`}>{value}</p></Card>;
}

void Cell;
