'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, Edit, Eye, PackagePlus, Plus, Search, Trash2, Power, PowerOff, Boxes } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { ConfirmDialog, EmptyState, ErrorState, PageHeader, Pagination } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TableSkeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import type { Category, Paginated, Product } from '@/lib/types';
import { formatMoney, formatNumber } from '@/lib/utils';

function ProductsInner() {
  const { t, locale, activeOrg } = useAuth();
  const qc = useQueryClient();
  const params = useSearchParams();
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState<string>(params.get('status') ?? 'all');
  const [categoryId, setCategoryId] = useState<string>(params.get('categoryId') ?? 'all');
  const [lowStock, setLowStock] = useState(params.get('lowStock') === 'true');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkConfirm, setBulkConfirm] = useState<'delete' | null>(null);

  useEffect(() => { const id = setTimeout(() => { setDebounced(search); setPage(1); }, 350); return () => clearTimeout(id); }, [search]);
  useEffect(() => { setSelected(new Set()); }, [page, status, categoryId, lowStock, debounced]);

  const { data: categories } = useQuery({ queryKey: ['categories', activeOrg?.id], queryFn: async () => (await api.get<Category[]>('/categories')).data, enabled: !!activeOrg });

  // apiFetch returns { data, meta } — keep both
  const productsQuery = useQuery({
    queryKey: ['products-list', activeOrg?.id, page, debounced, status, categoryId, lowStock],
    queryFn: async () => { const res = await api.get<Product[]>('/products', { page, perPage: 10, search: debounced || undefined, status: status === 'all' ? undefined : status, categoryId: categoryId === 'all' ? undefined : categoryId, lowStock: lowStock ? 'true' : undefined }); return { items: res.data, meta: res.meta as unknown as Paginated<Product>['meta'] }; },
    enabled: !!activeOrg,
  });

  const invalidate = () => { qc.invalidateQueries({ queryKey: ['products-list'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/products/${id}`), onSuccess: () => { toast.success(t('deleted')); invalidate(); }, onError: (e) => toast.error(errorMessage(e)) });
  const bulk = useMutation({
    mutationFn: (payload: { ids: string[]; action: string; quantity?: number }) => api.post<{ affected: number; notFound: number }>('/products/bulk', payload),
    onSuccess: (res) => { toast.success(`${formatNumber(res.data.affected, locale)} ${t('updated')}`); setSelected(new Set()); setBulkConfirm(null); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const items = productsQuery.data?.items ?? [];
  const meta = productsQuery.data?.meta;
  const allChecked = items.length > 0 && items.every((p) => selected.has(p.id));
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(items.map((p) => p.id)));
  const toggle = (id: string) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const currency = (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT';

  return (
    <div>
      <PageHeader title={t('products')} actions={<Button asChild><Link href="/products/new"><Plus />{t('newProduct')}</Link></Button>} />
      <Card className="p-4">
        <div className="mb-4 flex flex-col gap-2 md:flex-row md:items-center">
          <div className="relative flex-1">
            <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`${t('search')} (نام یا SKU)`} className="ps-9" aria-label={t('search')} />
          </div>
          <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
            <SelectTrigger className="md:w-40" aria-label={t('status')}><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">{t('all')}</SelectItem><SelectItem value="ACTIVE">{t('active')}</SelectItem><SelectItem value="DRAFT">{t('draft')}</SelectItem><SelectItem value="ARCHIVED">{t('archived')}</SelectItem></SelectContent>
          </Select>
          <Select value={categoryId} onValueChange={(v) => { setCategoryId(v); setPage(1); }}>
            <SelectTrigger className="md:w-44" aria-label={t('category')}><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">{t('all')}</SelectItem>{(categories ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent>
          </Select>
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"><Checkbox checked={lowStock} onCheckedChange={(v) => { setLowStock(!!v); setPage(1); }} />{t('lowStock')}</label>
        </div>

        {selected.size > 0 ? (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-2 text-sm">
            <span className="font-medium">{formatNumber(selected.size, locale)} {t('selected')}</span>
            <div className="flex-1" />
            <Button size="sm" variant="outline" onClick={() => bulk.mutate({ ids: [...selected], action: 'activate' })}><Power />{t('activate')}</Button>
            <Button size="sm" variant="outline" onClick={() => bulk.mutate({ ids: [...selected], action: 'deactivate' })}><PowerOff />{t('deactivate')}</Button>
            <Button size="sm" variant="outline" onClick={() => bulk.mutate({ ids: [...selected], action: 'archive' })}><Archive />{t('archive')}</Button>
            <Button size="sm" variant="outline" onClick={() => bulk.mutate({ ids: [...selected], action: 'adjust_stock', quantity: 10 })}><Boxes />+10 {t('stock')}</Button>
            <Button size="sm" variant="destructive" onClick={() => setBulkConfirm('delete')}><Trash2 />{t('delete')}</Button>
          </div>
        ) : null}

        {productsQuery.isLoading ? <TableSkeleton rows={6} cols={6} /> : null}
        {productsQuery.isError ? <ErrorState message={errorMessage(productsQuery.error)} onRetry={() => productsQuery.refetch()} retryLabel={t('retry')} /> : null}
        {!productsQuery.isLoading && !productsQuery.isError && items.length === 0 ? (
          <EmptyState title={t('noData')} description="محصولی با این مشخصات پیدا نشد." action={<Button asChild><Link href="/products/new"><PackagePlus />{t('newProduct')}</Link></Button>} />
        ) : null}
        {items.length > 0 ? (
          <>
            <Table>
              <TableHeader><TableRow>
                <TableHead className="w-8"><Checkbox checked={allChecked} onCheckedChange={toggleAll} aria-label="select all" /></TableHead>
                <TableHead>{t('products')}</TableHead><TableHead>{t('sku')}</TableHead><TableHead>{t('category')}</TableHead><TableHead>{t('price')}</TableHead><TableHead>{t('stock')}</TableHead><TableHead>{t('status')}</TableHead><TableHead className="text-end">{t('actions')}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {items.map((p) => (
                  <TableRow key={p.id} data-state={selected.has(p.id) ? 'selected' : undefined}>
                    <TableCell><Checkbox checked={selected.has(p.id)} onCheckedChange={() => toggle(p.id)} aria-label={`select ${p.name}`} /></TableCell>
                    <TableCell>
                      <Link href={`/products/${p.id}`} className="flex items-center gap-3">
                        {p.image ? <img src={p.image.url} alt={p.image.alt ?? p.name} className="h-9 w-9 rounded-md border border-border object-cover" /> : <div className="flex h-9 w-9 items-center justify-center rounded-md bg-surface-2 text-muted"><PackagePlus className="h-4 w-4" /></div>}
                        <div><p className="font-medium hover:text-primary">{p.name}</p>{p.variantCount > 0 ? <p className="text-xs text-muted">{formatNumber(p.variantCount, locale)} {t('variants')}</p> : null}</div>
                      </Link>
                    </TableCell>
                    <TableCell className="ltr-digits font-mono text-xs">{p.sku}</TableCell>
                    <TableCell className="text-muted">{p.category?.name ?? '—'}</TableCell>
                    <TableCell className="ltr-digits">{formatMoney(p.price, currency, locale)}</TableCell>
                    <TableCell><span className={p.isLowStock ? 'font-medium text-warning' : ''}>{formatNumber(p.stock, locale)}</span>{p.isLowStock ? <Badge variant="warning" className="ms-1.5">{t('lowStock')}</Badge> : null}</TableCell>
                    <TableCell><StatusBadge status={p.status} /></TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button asChild size="icon" variant="ghost" aria-label={t('view')}><Link href={`/products/${p.id}`}><Eye /></Link></Button>
                        <Button asChild size="icon" variant="ghost" aria-label={t('edit')}><Link href={`/products/${p.id}/edit`}><Edit /></Link></Button>
                        <Button size="icon" variant="ghost" className="text-error hover:text-error" aria-label={t('delete')} onClick={() => { if (confirm(`${t('areYouSure')} «${p.name}» ${t('delete')} شود؟`)) remove.mutate(p.id); }}><Trash2 /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {meta ? <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} perPage={meta.perPage} onPage={setPage} t={t} /> : null}
          </>
        ) : null}
      </Card>
      {bulkConfirm === 'delete' ? <ConfirmDialog title={t('delete')} description={`${formatNumber(selected.size, locale)} ${t('products')} ${t('deleted')}?`} confirmLabel={t('yesDelete')} onCancel={() => setBulkConfirm(null)} onConfirm={() => bulk.mutate({ ids: [...selected], action: 'delete' })} loading={bulk.isPending} /> : null}
    </div>
  );
}

export default function ProductsPage() { return <Suspense fallback={<TableSkeleton />}><ProductsInner /></Suspense>; }
