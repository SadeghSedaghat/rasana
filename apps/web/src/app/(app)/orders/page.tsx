'use client';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search, ShoppingCart } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useAuth } from '@/components/providers';
import { EmptyState, ErrorState, PageHeader, Pagination } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';
import type { OrderListItem, Paginated } from '@/lib/types';
import { formatDate, formatMoney, formatNumber } from '@/lib/utils';

const STATUSES = ['PENDING', 'CONFIRMED', 'PROCESSING', 'SHIPPED', 'DELIVERED', 'CANCELLED', 'REFUNDED'];
const PAYMENTS = ['UNPAID', 'PAID', 'FAILED', 'REFUNDED'];
const SOURCES = ['MANUAL', 'BASALAM', 'WOOCOMMERCE', 'SHOPIFY'];

function OrdersInner() {
  const { t, locale, activeOrg } = useAuth();
  const params = useSearchParams();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState(params.get('status') ?? 'all');
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [source, setSource] = useState('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sortBy, setSortBy] = useState('placedAt');
  const [page, setPage] = useState(1);

  useEffect(() => { const id = setTimeout(() => { setDebounced(search); setPage(1); }, 350); return () => clearTimeout(id); }, [search]);

  const query = useQuery({
    queryKey: ['orders', activeOrg?.id, page, debounced, status, paymentStatus, source, from, to, sortBy],
    queryFn: async () => {
      const res = await api.get<OrderListItem[]>('/orders', { page, perPage: 10, search: debounced || undefined, status: status === 'all' ? undefined : status, paymentStatus: paymentStatus === 'all' ? undefined : paymentStatus, source: source === 'all' ? undefined : source, from: from || undefined, to: to ? new Date(`${to}T23:59:59.999Z`).toISOString() : undefined, sortBy, sortOrder: 'desc' });
      return { items: res.data, meta: res.meta as unknown as Paginated<OrderListItem>['meta'] };
    },
    enabled: !!activeOrg,
  });
  const currency = (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT';
  const items = query.data?.items ?? [];
  const meta = query.data?.meta;

  return (
    <div>
      <PageHeader title={t('orders')} actions={<Button asChild><Link href="/orders/new"><Plus />{t('newOrder')}</Link></Button>} />
      <Card className="p-4">
        <div className="mb-4 grid gap-2 md:grid-cols-3 xl:grid-cols-6">
          <div className="relative md:col-span-2 xl:col-span-2">
            <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`${t('search')} (شماره سفارش، مشتری، تلفن)`} className="ps-9" aria-label={t('search')} />
          </div>
          <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}><SelectTrigger aria-label={t('status')}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('status')}: {t('all')}</SelectItem>{STATUSES.map((s) => <SelectItem key={s} value={s}>{statusLabel(s, locale)}</SelectItem>)}</SelectContent></Select>
          <Select value={paymentStatus} onValueChange={(v) => { setPaymentStatus(v); setPage(1); }}><SelectTrigger aria-label={t('payment')}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('payment')}: {t('all')}</SelectItem>{PAYMENTS.map((s) => <SelectItem key={s} value={s}>{statusLabel(s, locale)}</SelectItem>)}</SelectContent></Select>
          <Select value={source} onValueChange={(v) => { setSource(v); setPage(1); }}><SelectTrigger aria-label={t('source')}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('source')}: {t('all')}</SelectItem>{SOURCES.map((s) => <SelectItem key={s} value={s}>{statusLabel(s, locale)}</SelectItem>)}</SelectContent></Select>
          <Select value={sortBy} onValueChange={(v) => { setSortBy(v); setPage(1); }}><SelectTrigger aria-label="sort"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="placedAt">جدیدترین</SelectItem><SelectItem value="total">بیشترین مبلغ</SelectItem><SelectItem value="orderNumber">شماره سفارش</SelectItem></SelectContent></Select>
          <div className="flex items-center gap-1.5 md:col-span-3 xl:col-span-6">
            <span className="text-xs text-muted">{t('from')}</span><input type="date" aria-label={t('from')} value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="h-8 rounded-md border border-border bg-background px-2 text-xs" />
            <span className="text-xs text-muted">{t('to')}</span><input type="date" aria-label={t('to')} value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="h-8 rounded-md border border-border bg-background px-2 text-xs" />
            {(from || to || search || status !== 'all' || paymentStatus !== 'all' || source !== 'all') ? <Button size="sm" variant="ghost" onClick={() => { setFrom(''); setTo(''); setSearch(''); setStatus('all'); setPaymentStatus('all'); setSource('all'); setPage(1); }}>{t('clear')}</Button> : null}
          </div>
        </div>

        {query.isLoading ? <TableSkeleton rows={6} cols={6} /> : null}
        {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} retryLabel={t('retry')} /> : null}
        {query.data && items.length === 0 ? <EmptyState title={t('noData')} description="سفارشی با این فیلترها پیدا نشد." icon={<ShoppingCart className="h-5 w-5" />} action={<Button asChild><Link href="/orders/new"><Plus />{t('newOrder')}</Link></Button>} /> : null}
        {items.length > 0 ? (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>شماره سفارش</TableHead><TableHead>{t('customer')}</TableHead><TableHead>{t('date')}</TableHead><TableHead>{t('items')}</TableHead><TableHead>{t('total')}</TableHead><TableHead>{t('payment')}</TableHead><TableHead>{t('status')}</TableHead><TableHead>{t('source')}</TableHead></TableRow></TableHeader>
              <TableBody>{items.map((o) => (
                <TableRow key={o.id}>
                  <TableCell><Link href={`/orders/${o.id}`} className="ltr-digits font-mono text-sm font-medium text-primary hover:underline">{o.orderNumber}</Link></TableCell>
                  <TableCell>{o.customer?.name ?? '—'}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted">{formatDate(o.placedAt, locale, true)}</TableCell>
                  <TableCell>{formatNumber(o.itemCount, locale)}</TableCell>
                  <TableCell className="ltr-digits whitespace-nowrap font-medium">{formatMoney(o.total, currency, locale)}</TableCell>
                  <TableCell><StatusBadge status={o.paymentStatus} /></TableCell>
                  <TableCell><StatusBadge status={o.status} /></TableCell>
                  <TableCell><span className="text-xs text-muted">{statusLabel(o.source, locale)}</span></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
            {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} perPage={meta.perPage} onPage={setPage} t={t} /> : null}
          </>
        ) : null}
      </Card>
    </div>
  );
}
export default function OrdersPage() { return <Suspense fallback={<TableSkeleton />}><OrdersInner /></Suspense>; }
