'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Boxes, Edit, History, ImagePlus, Package, Send, Star, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { ConfirmDialog, ErrorState, PageHeader } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton, TableSkeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';
import type { InventoryTx, Paginated, Product } from '@/lib/types';
import { formatDate, formatMoney, formatNumber } from '@/lib/utils';

export default function ProductDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, activeOrg } = useAuth();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustQty, setAdjustQty] = useState('10');
  const [adjustReason, setAdjustReason] = useState('');
  const [invPage, setInvPage] = useState(1);
  const [imageToDelete, setImageToDelete] = useState<string | null>(null);

  const productQuery = useQuery({ queryKey: ['product', activeOrg?.id, id], queryFn: async () => (await api.get<Product>(`/products/${id}`)).data, enabled: !!activeOrg && !!id });
  const invQuery = useQuery({ queryKey: ['product-inventory', activeOrg?.id, id, invPage], queryFn: async () => { const r = await api.get<InventoryTx[]>(`/products/${id}/inventory`, { page: invPage, perPage: 10 }); return { items: r.data, meta: r.meta as unknown as Paginated<InventoryTx>['meta'] }; }, enabled: !!activeOrg && !!id });

  const refresh = () => { qc.invalidateQueries({ queryKey: ['product', activeOrg?.id, id] }); qc.invalidateQueries({ queryKey: ['product-inventory', activeOrg?.id, id] }); qc.invalidateQueries({ queryKey: ['products-list'] }); };

  const adjust = useMutation({
    mutationFn: () => api.post(`/products/${id}/inventory/adjust`, { quantity: Number(adjustQty), reason: adjustReason || undefined }),
    onSuccess: () => { toast.success(t('saved')); setAdjustOpen(false); setAdjustReason(''); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const upload = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append('file', file); return api.upload(`/products/${id}/images`, fd); },
    onSuccess: () => { toast.success(t('saved')); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const removeImage = useMutation({ mutationFn: (imageId: string) => api.delete(`/products/${id}/images/${imageId}`), onSuccess: () => { toast.success(t('deleted')); setImageToDelete(null); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const setPrimary = useMutation({ mutationFn: (imageId: string) => api.post(`/products/${id}/images/${imageId}/primary`), onSuccess: () => { toast.success(t('updated')); refresh(); }, onError: (e) => toast.error(errorMessage(e)) });
  const push = useMutation({
    mutationFn: () => api.post<{ action: string; externalId: string }>(`/products/${id}/push-to-basalam`),
    onSuccess: (r) => { toast.success(r.data.action === 'created' ? `در باسلام ایجاد شد (#${r.data.externalId})` : `در باسلام به‌روزرسانی شد (#${r.data.externalId})`); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const p = productQuery.data;
  const currency = (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT';

  if (productQuery.isLoading) return <div className="space-y-4"><Skeleton className="h-8 w-64" /><div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-72 lg:col-span-2" /><Skeleton className="h-72" /></div></div>;
  if (productQuery.isError || !p) return <ErrorState message={productQuery.isError ? errorMessage(productQuery.error) : undefined} onRetry={() => productQuery.refetch()} retryLabel={t('retry')} />;

  return (
    <div>
      <PageHeader
        title={p.name}
        description={`SKU: ${p.sku}`}
        actions={
          <>
            <Button asChild variant="outline"><Link href="/products"><Package />{t('back')}</Link></Button>
            <Button asChild variant="outline"><Link href={`/products/${p.id}/edit`}><Edit />{t('edit')}</Link></Button>
            <Button variant="secondary" onClick={() => push.mutate()} loading={push.isPending} title={t('pushToBasalam')}><Send />{t('pushToBasalam')}</Button>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader className="flex-row items-center justify-between"><CardTitle>{t('images')}</CardTitle><Button size="sm" variant="outline" onClick={() => fileRef.current?.click()} loading={upload.isPending}><ImagePlus />{t('uploadImage')}</Button><input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ''; }} /></CardHeader>
            <CardContent>
              {p.images && p.images.length > 0 ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {p.images.map((img) => (
                    <div key={img.id} className="group relative overflow-hidden rounded-md border border-border bg-background">
                      <img src={img.url} alt={img.alt ?? p.name} className="aspect-square w-full object-cover" />
                      {img.isPrimary ? <Badge className="absolute start-1.5 top-1.5"><Star className="h-3 w-3" />{t('setPrimary')}</Badge> : null}
                      <div className="absolute inset-x-0 bottom-0 flex justify-end gap-1 bg-gradient-to-t from-black/80 to-transparent p-1.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
                        {!img.isPrimary ? <Button size="icon" variant="secondary" className="h-7 w-7" aria-label={t('setPrimary')} onClick={() => setPrimary.mutate(img.id)}><Star /></Button> : null}
                        <Button size="icon" variant="destructive" className="h-7 w-7" aria-label={t('delete')} onClick={() => setImageToDelete(img.id)}><Trash2 /></Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : <p className="py-8 text-center text-sm text-muted">تصویری برای این محصول آپلود نشده است.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t('description')}</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {p.shortDescription ? <p className="text-muted">{p.shortDescription}</p> : null}
              {p.description ? <p className="whitespace-pre-line leading-7 text-foreground/90">{p.description}</p> : <p className="text-muted">توضیحاتی ثبت نشده است.</p>}
            </CardContent>
          </Card>

          {p.variants && p.variants.length > 0 ? (
            <Card>
              <CardHeader><CardTitle>{t('variants')}</CardTitle></CardHeader>
              <CardContent>
                <Table><TableHeader><TableRow><TableHead>{t('name')}</TableHead><TableHead>{t('sku')}</TableHead><TableHead>{t('price')}</TableHead><TableHead>{t('stock')}</TableHead></TableRow></TableHeader>
                  <TableBody>{p.variants.map((v) => <TableRow key={v.id}><TableCell>{v.name}</TableCell><TableCell className="ltr-digits font-mono text-xs">{v.sku}</TableCell><TableCell className="ltr-digits">{v.price ? formatMoney(v.price, currency, locale) : '—'}</TableCell><TableCell>{formatNumber(v.stock, locale)}</TableCell></TableRow>)}</TableBody>
                </Table>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader className="flex-row items-center justify-between"><CardTitle className="flex items-center gap-2"><History className="h-4 w-4" />{t('inventoryHistory')}</CardTitle><Button size="sm" variant="outline" onClick={() => setAdjustOpen(true)}><Boxes />{t('adjustStock')}</Button></CardHeader>
            <CardContent>
              {invQuery.isLoading ? <TableSkeleton rows={4} cols={5} /> : null}
              {invQuery.data && invQuery.data.items.length === 0 ? <p className="py-6 text-center text-sm text-muted">{t('noData')}</p> : null}
              {invQuery.data && invQuery.data.items.length > 0 ? (
                <>
                  <Table><TableHeader><TableRow><TableHead>{t('date')}</TableHead><TableHead>نوع</TableHead><TableHead>تغییر</TableHead><TableHead>موجودی پس از تغییر</TableHead><TableHead>{t('reason')}</TableHead></TableRow></TableHeader>
                    <TableBody>{invQuery.data.items.map((tx) => (
                      <TableRow key={tx.id}>
                        <TableCell className="text-xs text-muted">{formatDate(tx.createdAt, locale, true)}</TableCell>
                        <TableCell><Badge variant="secondary">{statusLabel(tx.type, locale)}</Badge></TableCell>
                        <TableCell><span className={tx.quantity > 0 ? 'inline-flex items-center gap-1 text-success ltr-digits' : 'inline-flex items-center gap-1 text-error ltr-digits'}>{tx.quantity > 0 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}{tx.quantity > 0 ? '+' : ''}{formatNumber(tx.quantity, locale)}</span></TableCell>
                        <TableCell className="ltr-digits">{formatNumber(tx.balanceAfter, locale)}</TableCell>
                        <TableCell className="text-muted">{tx.reason ?? '—'}</TableCell>
                      </TableRow>
                    ))}</TableBody>
                  </Table>
                  {invQuery.data.meta.totalPages > 1 ? <div className="mt-3 flex items-center justify-end gap-2"><Button size="sm" variant="outline" disabled={invPage <= 1} onClick={() => setInvPage((p2) => p2 - 1)}>{t('previous')}</Button><span className="text-xs text-muted">{formatNumber(invPage, locale)} / {formatNumber(invQuery.data.meta.totalPages, locale)}</span><Button size="sm" variant="outline" disabled={invPage >= invQuery.data.meta.totalPages} onClick={() => setInvPage((p2) => p2 + 1)}>{t('next')}</Button></div> : null}
                </>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>اطلاعات محصول</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Row label={t('status')} value={<StatusBadge status={p.status} />} />
              <Row label={t('price')} value={<span className="ltr-digits font-medium">{formatMoney(p.price, currency, locale)}</span>} />
              {p.compareAtPrice ? <Row label={t('compareAtPrice')} value={<span className="ltr-digits line-through text-muted">{formatMoney(p.compareAtPrice, currency, locale)}</span>} /> : null}
              {p.costPrice ? <Row label={t('costPrice')} value={<span className="ltr-digits">{formatMoney(p.costPrice, currency, locale)}</span>} /> : null}
              <Row label={t('stock')} value={<span className={p.isLowStock ? 'font-medium text-warning' : ''}>{formatNumber(p.stock, locale)}{p.isLowStock ? ` (${t('lowStock')})` : ''}</span>} />
              <Row label={t('lowStockThreshold')} value={formatNumber(p.lowStockThreshold, locale)} />
              <Row label={t('category')} value={p.category?.name ?? '—'} />
              <Row label={t('weight')} value={p.weight ? `${formatNumber(p.weight, locale)} g` : '—'} />
              <Row label={t('barcode')} value={p.barcode ?? '—'} />
              <Row label={t('viewOnBasalam')} value={p.externalId ? <span className="ltr-digits">#{p.externalId} {p.externalStatus ? <Badge variant="secondary" className="ms-1">{p.externalStatus}</Badge> : null}</span> : '—'} />
              <Row label={t('lastSync')} value={p.lastSyncedAt ? formatDate(p.lastSyncedAt, locale, true) : t('never')} />
              <Row label={t('created')} value={formatDate(p.createdAt, locale, true)} />
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={adjustOpen} onOpenChange={setAdjustOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('adjustStock')}</DialogTitle><DialogDescription>عدد مثبت برای افزایش و عدد منفی برای کاهش موجودی. موجودی فعلی: {formatNumber(p.stock, locale)}</DialogDescription></DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); if (!Number.isInteger(Number(adjustQty)) || Number(adjustQty) === 0) { toast.error('عدد معتبر و غیرصفر وارد کنید'); return; } adjust.mutate(); }} className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="adj-qty">تغییر موجودی</Label><Input id="adj-qty" type="number" dir="ltr" value={adjustQty} onChange={(e) => setAdjustQty(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="adj-reason">{t('reason')}</Label><Textarea id="adj-reason" value={adjustReason} onChange={(e) => setAdjustReason(e.target.value)} placeholder="مثلاً: شمارش انبار" /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setAdjustOpen(false)}>{t('cancel')}</Button><Button type="submit" loading={adjust.isPending}>{t('adjust')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {imageToDelete ? <ConfirmDialog title={t('delete')} description="این تصویر حذف شود؟" confirmLabel={t('yesDelete')} onCancel={() => setImageToDelete(null)} onConfirm={() => removeImage.mutate(imageToDelete)} loading={removeImage.isPending} /> : null}
    </div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3 border-b border-border pb-2.5 last:border-0 last:pb-0"><span className="text-muted">{label}</span><span className="text-end">{value}</span></div>;
}
