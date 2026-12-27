'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellRing, CheckCheck } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { EmptyState, ErrorState, PageHeader, Pagination } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { TableSkeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';
import type { NotificationItem, Paginated } from '@/lib/types';
import { formatRelative } from '@/lib/utils';
import { cn } from '@/lib/utils';

export default function NotificationsPage() {
  const { t, locale, activeOrg } = useAuth();
  const qc = useQueryClient();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);

  const query = useQuery({
    queryKey: ['notifications', activeOrg?.id, page, unreadOnly],
    queryFn: async () => { const res = await api.get<NotificationItem[]>('/notifications', { page, perPage: 15, unread: unreadOnly ? 'true' : undefined }); return { items: res.data, meta: res.meta as unknown as Paginated<NotificationItem>['meta'] }; },
    enabled: !!activeOrg,
  });
  const invalidate = () => { qc.invalidateQueries({ queryKey: ['notifications'] }); qc.invalidateQueries({ queryKey: ['notifications-unread'] }); };
  const markRead = useMutation({ mutationFn: (id: string) => api.post(`/notifications/${id}/read`), onSuccess: invalidate, onError: (e) => toast.error(errorMessage(e)) });
  const markAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSuccess: () => { toast.success(t('saved')); invalidate(); }, onError: (e) => toast.error(errorMessage(e)) });

  const items = query.data?.items ?? [];
  const meta = query.data?.meta;

  return (
    <div>
      <PageHeader
        title={t('notifications')}
        actions={<>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted"><Switch checked={unreadOnly} onCheckedChange={(v) => { setUnreadOnly(v); setPage(1); }} />{t('unreadOnly')}</label>
          <Button variant="outline" onClick={() => markAll.mutate()} loading={markAll.isPending}><CheckCheck />{t('markAllRead')}</Button>
        </>}
      />
      <Card className="p-4">
        {query.isLoading ? <TableSkeleton rows={6} cols={2} /> : null}
        {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} retryLabel={t('retry')} /> : null}
        {query.data && items.length === 0 ? <EmptyState title={t('noNotifications')} icon={<Bell className="h-5 w-5" />} /> : null}
        {items.length > 0 ? (
          <ul className="space-y-2">
            {items.map((n) => (
              <li key={n.id} className={cn('flex items-start gap-3 rounded-lg border p-3.5 transition-colors', n.read ? 'border-border bg-transparent' : 'border-primary/30 bg-primary/5')}>
                <div className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full', n.read ? 'bg-surface-2 text-muted' : 'bg-primary/20 text-indigo-300')}>{n.read ? <Bell className="h-4 w-4" /> : <BellRing className="h-4 w-4" />}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><p className="font-medium">{n.title}</p><Badge variant="secondary">{statusLabel(n.type, locale)}</Badge></div>
                  <p className="mt-1 text-sm text-muted">{n.body}</p>
                  <div className="mt-1.5 flex items-center gap-3 text-xs text-muted"><span>{formatRelative(n.createdAt, locale)}</span>{n.link ? <Link href={n.link} className="text-primary hover:underline">{t('view')}</Link> : null}</div>
                </div>
                {!n.read ? <Button size="sm" variant="ghost" onClick={() => markRead.mutate(n.id)}>{t('markRead')}</Button> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} perPage={meta.perPage} onPage={setPage} t={t} /> : null}
      </Card>
    </div>
  );
}
