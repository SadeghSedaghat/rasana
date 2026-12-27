'use client';
import { useQuery } from '@tanstack/react-query';
import { Check, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '@/components/providers';
import { ErrorState, PageHeader } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';
import type { RoleName } from '@/lib/types';

interface RolesData {
  roles: { name: RoleName; description: string; rank: number; permissions: string[] }[];
  permissions: { key: string; group: string; description: string }[];
  currentRole: RoleName;
}

export default function RolesPage() {
  const { t, locale, activeOrg } = useAuth();
  const query = useQuery({ queryKey: ['roles', activeOrg?.id], queryFn: async () => (await api.get<RolesData>('/roles')).data, enabled: !!activeOrg });

  return (
    <div>
      <PageHeader title={t('roles')} description="دسترسی‌ها همیشه در سرور (API) اعمال می‌شوند؛ پنهان‌سازی در رابط کاربری فقط جنبه نمایشی دارد." />
      {query.isLoading ? <Skeleton className="h-96 w-full" /> : null}
      {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} retryLabel={t('retry')} /> : null}
      {query.data ? (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            {query.data.roles.map((r) => (
              <Card key={r.name} className={r.name === query.data!.currentRole ? 'border-primary/60 p-4 shadow-glow' : 'p-4'}>
                <div className="flex items-center justify-between"><p className="flex items-center gap-1.5 font-semibold"><ShieldCheck className="h-4 w-4 text-primary" />{statusLabel(r.name, locale)}</p>{r.name === query.data!.currentRole ? <Badge variant="default">{t('yourRole')}</Badge> : null}</div>
                <p className="mt-2 text-xs leading-5 text-muted">{r.description}</p>
                <p className="mt-2 text-xs text-muted">{new Intl.NumberFormat('fa-IR').format(r.permissions.length)} دسترسی</p>
              </Card>
            ))}
          </div>
          <Card className="p-4">
            <h2 className="mb-3 font-semibold">{t('permissionsMatrix')}</h2>
            <Table>
              <TableHeader><TableRow><TableHead className="min-w-[220px]">دسترسی</TableHead>{query.data.roles.map((r) => <TableHead key={r.name} className="text-center">{statusLabel(r.name, locale)}</TableHead>)}</TableRow></TableHeader>
              <TableBody>
                {Array.from(new Set(query.data.permissions.map((p) => p.group))).map((group) => [
                  <TableRow key={`g-${group}`} className="bg-surface-2/60 hover:bg-surface-2/60"><TableCell colSpan={query.data!.roles.length + 1} className="py-1.5 text-xs font-semibold uppercase tracking-wide text-muted">{group}</TableCell></TableRow>,
                  ...query.data!.permissions.filter((p) => p.group === group).map((p) => (
                    <TableRow key={p.key}>
                      <TableCell><p className="text-sm">{p.description}</p><p className="ltr-digits font-mono text-[11px] text-muted">{p.key}</p></TableCell>
                      {query.data!.roles.map((r) => <TableCell key={r.name} className="text-center">{r.permissions.includes(p.key) ? <Check className="mx-auto h-4 w-4 text-success" aria-label="allowed" /> : <X className="mx-auto h-4 w-4 text-muted-foreground/50" aria-label="denied" />}</TableCell>)}
                    </TableRow>
                  )),
                ])}
              </TableBody>
            </Table>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
