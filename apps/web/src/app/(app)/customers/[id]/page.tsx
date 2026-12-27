'use client';
import { useQuery } from '@tanstack/react-query';
import { Mail, MapPin, Phone } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useAuth } from '@/components/providers';
import { ErrorState, PageHeader } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import type { CustomerDetail } from '@/lib/types';
import { formatDate, formatMoney, formatNumber } from '@/lib/utils';

export default function CustomerDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, activeOrg } = useAuth();
  const query = useQuery({ queryKey: ['customer', activeOrg?.id, id], queryFn: async () => (await api.get<CustomerDetail>(`/customers/${id}`)).data, enabled: !!activeOrg && !!id });
  const currency = (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT';
  const c = query.data;
  if (query.isLoading) return <div className="space-y-4"><Skeleton className="h-8 w-56" /><Skeleton className="h-64" /></div>;
  if (query.isError || !c) return <ErrorState message={query.isError ? errorMessage(query.error) : undefined} onRetry={() => query.refetch()} retryLabel={t('retry')} />;
  return (
    <div>
      <PageHeader title={c.name} description={`${t('joinedAt')}: ${formatDate(c.createdAt, locale)}`} actions={<Button asChild variant="outline"><Link href="/customers">{t('back')}</Link></Button>} />
      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat title={t('totalSpent')} value={formatMoney(c.totalSpent, currency, locale)} />
        <Stat title={t('orderCount')} value={formatNumber(c.orderCount, locale)} />
        <Stat title={t('avgOrderValue')} value={formatMoney(c.averageOrderValue, currency, locale)} />
        <Stat title={t('lastOrder')} value={c.lastOrderAt ? formatDate(c.lastOrderAt, locale) : '—'} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader><CardTitle>اطلاعات تماس</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="flex items-center gap-2"><Phone className="h-4 w-4 text-muted" /><span className="ltr-digits">{c.phone ?? '—'}</span></p>
            <p className="flex items-center gap-2"><Mail className="h-4 w-4 text-muted" /><span className="ltr-digits">{c.email ?? '—'}</span></p>
            <p className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted" /><span>{[c.province, c.city, c.address].filter(Boolean).join('، ') || '—'}{c.postalCode ? ` — ${c.postalCode}` : ''}</span></p>
            {c.notes ? <p className="rounded-md bg-surface-2 p-3 text-xs leading-6 text-muted">{c.notes}</p> : null}
            {c.externalSource ? <p className="text-xs text-muted">منبع: {c.externalSource}</p> : null}
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>{t('purchaseHistory')}</CardTitle></CardHeader>
          <CardContent>
            {c.recentOrders.length === 0 ? <p className="py-8 text-center text-sm text-muted">{t('noData')}</p> : (
              <Table><TableHeader><TableRow><TableHead>سفارش</TableHead><TableHead>{t('date')}</TableHead><TableHead>{t('items')}</TableHead><TableHead>{t('total')}</TableHead><TableHead>{t('status')}</TableHead></TableRow></TableHeader>
                <TableBody>{c.recentOrders.map((o) => (
                  <TableRow key={o.id}><TableCell><Link href={`/orders/${o.id}`} className="ltr-digits font-mono text-primary hover:underline">{o.orderNumber}</Link></TableCell><TableCell className="text-xs text-muted">{formatDate(o.placedAt, locale, true)}</TableCell><TableCell>{formatNumber(o.itemCount, locale)}</TableCell><TableCell className="ltr-digits">{formatMoney(o.total, currency, locale)}</TableCell><TableCell><StatusBadge status={o.status} /></TableCell></TableRow>
                ))}</TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Stat({ title, value }: { title: string; value: string }) {
  return <Card className="p-5"><p className="text-sm text-muted">{title}</p><p className="ltr-digits mt-1 text-xl font-semibold">{value}</p></Card>;
}
