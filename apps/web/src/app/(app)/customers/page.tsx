'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit, Plus, Search, Trash2, Users } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { ConfirmDialog, EmptyState, ErrorState, PageHeader, Pagination } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import type { Customer, Paginated } from '@/lib/types';
import { formatMoney, formatNumber, formatRelative } from '@/lib/utils';

const emptyForm = { name: '', phone: '', email: '', city: '', province: '', address: '', postalCode: '', notes: '' };

export default function CustomersPage() {
  const { t, locale, activeOrg } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [toDelete, setToDelete] = useState<Customer | null>(null);
  useEffect(() => { const id = setTimeout(() => { setDebounced(search); setPage(1); }, 350); return () => clearTimeout(id); }, [search]);

  const query = useQuery({
    queryKey: ['customers', activeOrg?.id, page, debounced, sortBy],
    queryFn: async () => { const res = await api.get<Customer[]>('/customers', { page, perPage: 10, search: debounced || undefined, sortBy, sortOrder: 'desc' }); return { items: res.data, meta: res.meta as unknown as Paginated<Customer>['meta'] }; },
    enabled: !!activeOrg,
  });
  const invalidate = () => { qc.invalidateQueries({ queryKey: ['customers'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const save = useMutation({
    mutationFn: () => {
      const payload = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() || undefined]));
      return editing ? api.patch(`/customers/${editing.id}`, payload) : api.post('/customers', payload);
    },
    onSuccess: () => { toast.success(editing ? t('updated') : t('created')); setOpen(false); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/customers/${id}`), onSuccess: () => { toast.success(t('deleted')); setToDelete(null); invalidate(); }, onError: (e) => toast.error(errorMessage(e)) });

  const openCreate = () => { setEditing(null); setForm(emptyForm); setOpen(true); };
  const openEdit = (c: Customer) => { setEditing(c); setForm({ name: c.name, phone: c.phone ?? '', email: c.email ?? '', city: c.city ?? '', province: c.province ?? '', address: '', postalCode: '', notes: '' }); setOpen(true); };
  const items = query.data?.items ?? [];
  const meta = query.data?.meta;
  const currency = (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT';

  return (
    <div>
      <PageHeader title={t('customers')} actions={<Button onClick={openCreate}><Plus />{t('newCustomer')}</Button>} />
      <Card className="p-4">
        <div className="mb-4 flex flex-col gap-2 md:flex-row">
          <div className="relative flex-1"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`${t('search')} (نام، تلفن، ایمیل، شهر)`} className="ps-9" aria-label={t('search')} /></div>
          <Select value={sortBy} onValueChange={(v) => { setSortBy(v); setPage(1); }}><SelectTrigger className="md:w-48" aria-label="sort"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="createdAt">جدیدترین</SelectItem><SelectItem value="totalSpent">{t('totalSpent')}</SelectItem><SelectItem value="orderCount">{t('orderCount')}</SelectItem><SelectItem value="name">{t('name')}</SelectItem></SelectContent></Select>
        </div>
        {query.isLoading ? <TableSkeleton rows={6} cols={6} /> : null}
        {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} retryLabel={t('retry')} /> : null}
        {query.data && items.length === 0 ? <EmptyState title={t('noData')} icon={<Users className="h-5 w-5" />} action={<Button onClick={openCreate}><Plus />{t('newCustomer')}</Button>} /> : null}
        {items.length > 0 ? (
          <>
            <Table>
              <TableHeader><TableRow><TableHead>{t('name')}</TableHead><TableHead>{t('phone')}</TableHead><TableHead>{t('city')}</TableHead><TableHead>{t('orderCount')}</TableHead><TableHead>{t('totalSpent')}</TableHead><TableHead>{t('lastOrder')}</TableHead><TableHead className="text-end">{t('actions')}</TableHead></TableRow></TableHeader>
              <TableBody>{items.map((c) => (
                <TableRow key={c.id}>
                  <TableCell><Link href={`/customers/${c.id}`} className="font-medium text-primary hover:underline">{c.name}</Link>{c.externalSource ? <span className="ms-2 text-[10px] text-muted">({c.externalSource})</span> : null}</TableCell>
                  <TableCell className="ltr-digits">{c.phone ?? '—'}</TableCell><TableCell className="text-muted">{c.city ?? '—'}</TableCell>
                  <TableCell>{formatNumber(c.orderCount, locale)}</TableCell><TableCell className="ltr-digits">{formatMoney(c.totalSpent, currency, locale)}</TableCell>
                  <TableCell className="text-xs text-muted">{c.lastOrderAt ? formatRelative(c.lastOrderAt, locale) : '—'}</TableCell>
                  <TableCell><div className="flex justify-end gap-1"><Button size="icon" variant="ghost" aria-label={t('edit')} onClick={() => openEdit(c)}><Edit /></Button><Button size="icon" variant="ghost" className="text-error hover:text-error" aria-label={t('delete')} onClick={() => setToDelete(c)}><Trash2 /></Button></div></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
            {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} perPage={meta.perPage} onPage={setPage} t={t} /> : null}
          </>
        ) : null}
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing ? t('editCustomer') : t('newCustomer')}</DialogTitle><DialogDescription>اطلاعات تماس مشتری برای سفارش‌ها و پیگیری‌ها استفاده می‌شود.</DialogDescription></DialogHeader>
          <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (form.name.trim().length < 2) { toast.error('نام مشتری حداقل ۲ حرف است'); return; } save.mutate(); }}>
            <div className="space-y-1.5"><Label htmlFor="c-name">{t('name')}</Label><Input id="c-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="c-phone">{t('phone')}</Label><Input id="c-phone" dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="c-email">{t('email')}</Label><Input id="c-email" dir="ltr" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="c-city">{t('city')}</Label><Input id="c-city" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="c-province">{t('province')}</Label><Input id="c-province" value={form.province} onChange={(e) => setForm({ ...form, province: e.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="c-postal">{t('postalCode')}</Label><Input id="c-postal" dir="ltr" value={form.postalCode} onChange={(e) => setForm({ ...form, postalCode: e.target.value })} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="c-address">{t('address')}</Label><Textarea id="c-address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label htmlFor="c-notes">{t('notes')}</Label><Textarea id="c-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
            <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button type="submit" loading={save.isPending}>{t('save')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {toDelete ? <ConfirmDialog title={t('delete')} description={`مشتری «${toDelete.name}» حذف شود؟ سفارش‌های او حفظ می‌شوند.`} confirmLabel={t('yesDelete')} onCancel={() => setToDelete(null)} onConfirm={() => remove.mutate(toDelete.id)} loading={remove.isPending} /> : null}
    </div>
  );
}
