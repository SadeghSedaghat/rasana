'use client';
import type { ReactNode } from 'react';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

export function EmptyState({ title, description, icon, action, className }: { title: string; description?: string; icon?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-border px-6 py-14 text-center', className)}>
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-2 text-muted">{icon ?? <Inbox className="h-5 w-5" />}</div>
      <div>
        <p className="font-medium text-foreground">{title}</p>
        {description ? <p className="mt-1 max-w-sm text-sm text-muted">{description}</p> : null}
      </div>
      {action}
    </div>
  );
}

export function ErrorState({ title = 'خطا در دریافت اطلاعات', message, onRetry, retryLabel = 'تلاش مجدد' }: { title?: string; message?: string; onRetry?: () => void; retryLabel?: string }) {
  return (
    <Card className="flex flex-col items-center gap-3 border-error/30 p-8 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-error/15 text-error"><AlertTriangle className="h-5 w-5" /></div>
      <div>
        <p className="font-medium">{title}</p>
        {message ? <p className="mt-1 max-w-md text-sm text-muted">{message}</p> : null}
      </div>
      {onRetry ? <Button variant="outline" size="sm" onClick={onRetry}><RefreshCw />{retryLabel}</Button> : null}
    </Card>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="page-title">{title}</h1>
        {description ? <p className="page-subtitle mt-1">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function KpiSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <Card key={i} className="p-5"><Skeleton className="mb-3 h-4 w-24" /><Skeleton className="mb-2 h-8 w-32" /><Skeleton className="h-3 w-20" /></Card>
      ))}
    </div>
  );
}

export function Pagination({ page, totalPages, total, perPage, onPage, t }: { page: number; totalPages: number; total: number; perPage: number; onPage: (p: number) => void; t: (k: 'previous' | 'next' | 'page' | 'of' | 'rows') => string }) {
  return (
    <div className="flex flex-col items-center justify-between gap-3 pt-4 text-sm text-muted sm:flex-row">
      <span>{new Intl.NumberFormat('fa-IR').format(total)} {t('rows')}</span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>{t('previous')}</Button>
        <span className="px-2 text-xs">{t('page')} {new Intl.NumberFormat('fa-IR').format(page)} {t('of')} {new Intl.NumberFormat('fa-IR').format(Math.max(1, totalPages))}</span>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>{t('next')}</Button>
      </div>
      <span className="hidden sm:inline">{new Intl.NumberFormat('fa-IR').format(perPage)} / {t('page')}</span>
    </div>
  );
}

export function ConfirmDialog({ title, description, confirmLabel, cancelLabel = 'انصراف', onConfirm, onCancel, destructive = true, loading }: { title: string; description: string; confirmLabel: string; cancelLabel?: string; onConfirm: () => void; onCancel: () => void; destructive?: boolean; loading?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" role="alertdialog" aria-modal="true" aria-label={title} onClick={onCancel}>
      <Card className="w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="mt-2 text-sm text-muted">{description}</p>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={loading}>{cancelLabel}</Button>
          <Button variant={destructive ? 'destructive' : 'default'} onClick={onConfirm} loading={loading}>{confirmLabel}</Button>
        </div>
      </Card>
    </div>
  );
}
