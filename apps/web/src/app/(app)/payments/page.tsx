'use client';
import { useQuery } from '@tanstack/react-query';
import { CreditCard } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/components/providers';
import { EmptyState, ErrorState, PageHeader, Pagination } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Card } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';
import type { Paginated } from '@/lib/types';
import { formatDate, formatMoney, formatNumber } from '@/lib/utils';

interface PaymentRow { id: string; orderId: string; orderNumber: string; customerName: string | null; amount: string; method: string; status: string; reference: string | null; paidAt: string | null; createdAt: string }

export default function PaymentsPage() {
  const { t, locale, activeOrg } = useAuth();
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ['payments', activeOrg?.id, page, status],
    queryFn: async () => { const res = await api.get<PaymentRow[]>('/payments', { page, perPage: 15, status: status === 'all' ? undefined : status }); return { items: res.data, meta: res.meta as unknown as Paginated<PaymentRow>['meta'] & { totals?: { status: string; count: number; amount: string }[] } }; },
    enabled: !!activeOrg,
  });
  const currency = (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT';
  const items = query.data?.items ?? [];
  const meta = query.data?.meta;

  return (
    <div>
      <PageHeader title="پرداخت‌ها" description="دفتر پرداخت‌های ثبت‌شده برای سفارش‌ها" actions={<Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}><SelectTrigger className="w-40"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t('all')}</SelectItem><SelectItem value="PAID">{statusLabel('PAID', locale)}</SelectItem><SelectItem value="REFUNDED">{statusLabel('REFUNDED', locale)}</SelectItem><SelectItem value="FAILED">{statusLabel('FAILED', locale)}</SelectItem><SelectItem value="UNPAID">{statusLabel('UNPAID', locale)}</SelectItem></SelectContent></Select>} />
      {meta?.totals && meta.totals.length > 0 ? (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {meta.totals.map((s) => <Card key={s.status} className="p-4"><p className="text-xs text-muted">{statusLabel(s.status, locale)} · {formatNumber(s.count, locale)}</p><p className="ltr-digits mt-1 text-lg font-semibold">{formatMoney(s.amount, currency, locale)}</p></Card>)}
        </div>
      ) : null}
      <Card className="p-4">
        {query.isLoading ? <TableSkeleton rows={6} cols={6} /> : null}
        {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} retryLabel={t('retry')} /> : null}
        {query.data && items.length === 0 ? <EmptyState title={t('noData')} icon={<CreditCard className="h-5 w-5" />} /> : null}
        {items.length > 0 ? (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>سفارش</TableHead><TableHead>{t('customer')}</TableHead><TableHead>{t('amount')}</TableHead><TableHead>{t('method')}</TableHead><TableHead>{t('status')}</TableHead><TableHead>{t('reference')}</TableHead><TableHead>{t('date')}</TableHead></TableRow></TableHeader>
              <TableBody>{items.map((p) => (
                <TableRow key={p.id}><TableCell><Link href={`/orders/${p.orderId}`} className="ltr-digits font-mono text-primary hover:underline">{p.orderNumber}</Link></TableCell><TableCell>{p.customerName ?? '—'}</TableCell><TableCell className="ltr-digits font-medium">{formatMoney(p.amount, currency, locale)}</TableCell><TableCell>{statusLabel(p.method, locale)}</TableCell><TableCell><StatusBadge status={p.status} /></TableCell><TableCell className="ltr-digits text-xs text-muted">{p.reference ?? '—'}</TableCell><TableCell className="text-xs text-muted">{formatDate(p.paidAt ?? p.createdAt, locale, true)}</TableCell></TableRow>
              ))}</TableBody>
            </Table>
            {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} perPage={meta.perPage} onPage={setPage} t={t} /> : null}
          </>
        ) : null}
      </Card>
    </div>
  );
}
