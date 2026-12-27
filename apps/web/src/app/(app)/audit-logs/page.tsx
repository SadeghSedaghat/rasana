'use client';
import { useQuery } from '@tanstack/react-query';
import { FileClock, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '@/components/providers';
import { EmptyState, ErrorState, PageHeader, Pagination } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import type { AuditEntry, Paginated } from '@/lib/types';
import { formatDate, formatNumber } from '@/lib/utils';

export default function AuditLogsPage() {
  const { t, locale, activeOrg } = useAuth();
  const [action, setAction] = useState('');
  const [debounced, setDebounced] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => { const id = setTimeout(() => { setDebounced(action); setPage(1); }, 350); return () => clearTimeout(id); }, [action]);

  const query = useQuery({
    queryKey: ['audit-logs', activeOrg?.id, page, debounced, from, to],
    queryFn: async () => {
      const res = await api.get<AuditEntry[]>('/audit-logs', { page, perPage: 20, action: debounced || undefined, from: from || undefined, to: to ? new Date(`${to}T23:59:59.999Z`).toISOString() : undefined });
      return { items: res.data, meta: res.meta as unknown as Paginated<AuditEntry>['meta'] & { actions?: string[] } };
    },
    enabled: !!activeOrg,
  });
  const items = query.data?.items ?? [];
  const meta = query.data?.meta;

  return (
    <div>
      <PageHeader title={t('auditLogs')} description="همه عملیات حساس (ورود، تغییر نقش‌ها، محصولات، سفارش‌ها، اتصال‌ها و…) با جزئیات ثبت می‌شوند." />
      <Card className="p-4">
        <div className="mb-4 flex flex-col gap-2 md:flex-row md:items-center">
          <div className="relative flex-1"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><Input value={action} onChange={(e) => setAction(e.target.value)} placeholder="فیلتر بر اساس نوع عملیات (مثلاً product.)" className="ps-9" aria-label="action filter" list="audit-actions" /></div>
          <datalist id="audit-actions">{(meta?.actions ?? []).map((a) => <option key={a} value={a} />)}</datalist>
          <div className="flex items-center gap-1.5"><span className="text-xs text-muted">{t('from')}</span><input type="date" aria-label={t('from')} value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="h-9 rounded-md border border-border bg-background px-2 text-xs" /><span className="text-xs text-muted">{t('to')}</span><input type="date" aria-label={t('to')} value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="h-9 rounded-md border border-border bg-background px-2 text-xs" /></div>
          {(action || from || to) ? <Button variant="ghost" size="sm" onClick={() => { setAction(''); setFrom(''); setTo(''); setPage(1); }}>{t('clear')}</Button> : null}
        </div>
        {query.isLoading ? <TableSkeleton rows={8} cols={5} /> : null}
        {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} retryLabel={t('retry')} /> : null}
        {query.data && items.length === 0 ? <EmptyState title={t('noData')} icon={<FileClock className="h-5 w-5" />} /> : null}
        {items.length > 0 ? (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>زمان</TableHead><TableHead>عملیات</TableHead><TableHead>کاربر</TableHead><TableHead>موجودیت</TableHead><TableHead>IP</TableHead><TableHead>جزئیات</TableHead></TableRow></TableHeader>
              <TableBody>{items.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="whitespace-nowrap text-xs text-muted">{formatDate(a.createdAt, locale, true)}</TableCell>
                  <TableCell><Badge variant="secondary" className="font-mono text-[11px]">{a.action}</Badge></TableCell>
                  <TableCell className="text-sm">{a.actorName ?? '—'}<p className="ltr-digits text-xs text-muted">{a.actorEmail ?? ''}</p></TableCell>
                  <TableCell className="text-xs text-muted">{a.entityType ? `${a.entityType}${a.entityId ? ` · ${a.entityId.slice(0, 8)}…` : ''}` : '—'}</TableCell>
                  <TableCell className="ltr-digits text-xs text-muted">{a.ip ?? '—'}</TableCell>
                  <TableCell className="max-w-[280px]"><code className="ltr-digits block truncate text-[11px] text-muted" title={JSON.stringify(a.metadata)}>{Object.keys(a.metadata ?? {}).length ? JSON.stringify(a.metadata) : '—'}</code></TableCell>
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

void formatNumber;
