'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CreditCard, MapPin, Truck, User } from 'lucide-react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { ErrorState, PageHeader } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';
import type { OrderDetail, OrderStatus } from '@/lib/types';
import { formatDate, formatMoney, formatNumber } from '@/lib/utils';

const BASALAM_SHIPPING = ['SPECIAL', 'EXPRESS', 'COURIER', 'TRANSIT', 'TIPAX', 'MAHEX', 'CHAPAR', 'AMADAST', 'DECA', 'CHEETA', 'BOXIT', 'SALAM_RESAN', 'DIGIEXPRESS', 'TOPIN', 'PARSI', 'PINEX', 'SALAM_GATE', 'IREX', 'POSTEX'];
const PAYMENT_METHODS = ['CASH_ON_DELIVERY', 'ONLINE', 'CARD_TO_CARD', 'BANK_TRANSFER', 'OTHER'];

export default function OrderDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const { t, locale, activeOrg } = useAuth();
  const qc = useQueryClient();
  const [transition, setTransition] = useState<OrderStatus | null>(null);
  const [note, setNote] = useState('');
  const [tracking, setTracking] = useState('');
  const [shippingMethod, setShippingMethod] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('CASH_ON_DELIVERY');
  const [payRef, setPayRef] = useState('');
  const [editShipping, setEditShipping] = useState(false);
  const [shipMethodEdit, setShipMethodEdit] = useState('');
  const [trackingEdit, setTrackingEdit] = useState('');
  const [notesEdit, setNotesEdit] = useState('');

  const query = useQuery({ queryKey: ['order', activeOrg?.id, id], queryFn: async () => (await api.get<OrderDetail>(`/orders/${id}`)).data, enabled: !!activeOrg && !!id });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['order', activeOrg?.id, id] }); qc.invalidateQueries({ queryKey: ['orders'] }); qc.invalidateQueries({ queryKey: ['dashboard'] }); };

  const changeStatus = useMutation({
    mutationFn: (target: OrderStatus) => api.patch(`/orders/${id}/status`, { status: target, note: note || undefined, trackingCode: tracking || undefined, shippingMethod: shippingMethod || undefined }),
    onSuccess: () => { toast.success(t('updated')); setTransition(null); setNote(''); setTracking(''); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const recordPayment = useMutation({
    mutationFn: () => api.post(`/orders/${id}/payments`, { amount: Number(payAmount.replace(/[^\d]/g, '')), method: payMethod, reference: payRef || undefined }),
    onSuccess: () => { toast.success(t('saved')); setPayOpen(false); setPayAmount(''); setPayRef(''); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const updateShipping = useMutation({
    mutationFn: () => api.patch(`/orders/${id}/shipping`, { shippingMethod: shipMethodEdit || undefined, trackingCode: trackingEdit, notes: notesEdit }),
    onSuccess: () => { toast.success(t('saved')); setEditShipping(false); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const o = query.data;
  if (query.isLoading) return <div className="space-y-4"><Skeleton className="h-8 w-64" /><div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-80 lg:col-span-2" /><Skeleton className="h-80" /></div></div>;
  if (query.isError || !o) return <ErrorState message={query.isError ? errorMessage(query.error) : undefined} onRetry={() => query.refetch()} retryLabel={t('retry')} />;

  const currency = o.currency || 'IRT';
  const remaining = BigInt(o.total) - BigInt(o.amountPaid);
  const isMarketplace = o.source !== 'MANUAL';
  const needsShippingMethod = transition === 'SHIPPED' && isMarketplace;
  const address = (o.shippingAddress ?? {}) as Record<string, string | null>;

  const openTransition = (target: OrderStatus) => {
    setTransition(target);
    setNote('');
    setTracking(o.trackingCode ?? '');
    setShippingMethod('');
  };

  return (
    <div>
      <PageHeader
        title={`${t('orderDetails')} ${o.orderNumber}`}
        description={`${t('orderPlaced')}: ${formatDate(o.placedAt, locale, true)}`}
        actions={<><Button asChild variant="outline"><Link href="/orders">{t('back')}</Link></Button><Button variant="outline" onClick={() => { setShipMethodEdit(o.shippingMethod ?? ''); setTrackingEdit(o.trackingCode ?? ''); setNotesEdit(o.notes ?? ''); setEditShipping(true); }}><Truck />{t('shipping')}</Button></>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusBadge status={o.status} /><StatusBadge status={o.paymentStatus} /><Badge variant="secondary">{t('source')}: {statusLabel(o.source, locale)}</Badge>
        {o.externalStatus ? <Badge variant="outline">باسلام: {o.externalStatus}</Badge> : null}
        {o.externalId ? <Badge variant="outline" className="ltr-digits">#{o.externalId}</Badge> : null}
      </div>

      {o.allowedTransitions.length > 0 ? (
        <Card className="mb-4 p-4">
          <p className="mb-3 text-sm font-medium">{t('changeStatus')}</p>
          <div className="flex flex-wrap gap-2">
            {o.allowedTransitions.map((target) => (
              <Button key={target} size="sm" variant={target === 'CANCELLED' || target === 'REFUNDED' ? 'destructive' : 'default'} onClick={() => openTransition(target)} data-testid={`transition-${target}`}>
                <ArrowRight className="rtl:rotate-180" />{statusLabel(target, locale)}
              </Button>
            ))}
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>{t('items')}</CardTitle></CardHeader>
            <CardContent>
              <Table>
                <TableHeader><TableRow><TableHead>محصول</TableHead><TableHead>{t('sku')}</TableHead><TableHead>قیمت واحد</TableHead><TableHead>{t('quantity')}</TableHead><TableHead className="text-end">{t('total')}</TableHead></TableRow></TableHeader>
                <TableBody>{o.items.map((it) => (
                  <TableRow key={it.id}>
                    <TableCell>{it.productId && !it.productDeleted ? <Link href={`/products/${it.productId}`} className="font-medium text-primary hover:underline">{it.name}</Link> : <span>{it.name}</span>}</TableCell>
                    <TableCell className="ltr-digits font-mono text-xs">{it.sku ?? '—'}</TableCell>
                    <TableCell className="ltr-digits">{formatMoney(it.unitPrice, currency, locale)}</TableCell>
                    <TableCell>{formatNumber(it.quantity, locale)}</TableCell>
                    <TableCell className="ltr-digits text-end font-medium">{formatMoney(it.total, currency, locale)}</TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
              <dl className="ms-auto mt-4 w-full max-w-xs space-y-1.5 text-sm">
                <div className="flex justify-between"><dt className="text-muted">{t('subtotal')}</dt><dd className="ltr-digits">{formatMoney(o.subtotal, currency, locale)}</dd></div>
                {BigInt(o.discountTotal) > 0n ? <div className="flex justify-between"><dt className="text-muted">{t('discount')}</dt><dd className="ltr-digits text-success">−{formatMoney(o.discountTotal, currency, locale)}</dd></div> : null}
                <div className="flex justify-between"><dt className="text-muted">{t('shippingCost')}</dt><dd className="ltr-digits">{formatMoney(o.shippingTotal, currency, locale)}</dd></div>
                <div className="flex justify-between border-t border-border pt-2 text-base font-semibold"><dt>{t('total')}</dt><dd className="ltr-digits">{formatMoney(o.total, currency, locale)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">{t('amountPaid')}</dt><dd className="ltr-digits">{formatMoney(o.amountPaid, currency, locale)}</dd></div>
                <div className="flex justify-between"><dt className="text-muted">{t('remaining')}</dt><dd className={`ltr-digits ${remaining > 0n ? 'text-warning' : 'text-success'}`}>{formatMoney(remaining > 0n ? remaining : 0n, currency, locale)}</dd></div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between"><CardTitle>{t('payment')}</CardTitle>{remaining > 0n && o.status !== 'CANCELLED' && o.paymentStatus !== 'REFUNDED' ? <Button size="sm" onClick={() => { setPayAmount(remaining.toString()); setPayOpen(true); }}><CreditCard />{t('recordPayment')}</Button> : null}</CardHeader>
            <CardContent>
              {o.payments.length === 0 ? <p className="py-4 text-center text-sm text-muted">پرداختی ثبت نشده است.</p> : (
                <Table><TableHeader><TableRow><TableHead>{t('date')}</TableHead><TableHead>{t('amount')}</TableHead><TableHead>{t('method')}</TableHead><TableHead>{t('status')}</TableHead><TableHead>{t('reference')}</TableHead></TableRow></TableHeader>
                  <TableBody>{o.payments.map((p) => <TableRow key={p.id}><TableCell className="text-xs text-muted">{formatDate(p.paidAt ?? p.createdAt, locale, true)}</TableCell><TableCell className="ltr-digits">{formatMoney(p.amount, currency, locale)}</TableCell><TableCell>{statusLabel(p.method, locale)}</TableCell><TableCell><StatusBadge status={p.status} /></TableCell><TableCell className="ltr-digits text-xs text-muted">{p.reference ?? '—'}</TableCell></TableRow>)}</TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t('history')}</CardTitle></CardHeader>
            <CardContent>
              <ol className="relative space-y-4 border-s border-border ps-4">
                {o.statusHistory.map((h) => (
                  <li key={h.id} className="relative">
                    <span className="absolute -start-[21px] top-1.5 h-2 w-2 rounded-full bg-primary" />
                    <div className="flex flex-wrap items-center gap-2 text-sm">{h.fromStatus ? <><StatusBadge status={h.fromStatus} /><ArrowRight className="h-3 w-3 text-muted rtl:rotate-180" /></> : null}<StatusBadge status={h.toStatus} /></div>
                    <p className="mt-1 text-xs text-muted">{formatDate(h.createdAt, locale, true)}{h.changedBy ? ` · ${h.changedBy}` : ''}</p>
                    {h.note ? <p className="mt-1 text-xs text-foreground/80">{h.note}</p> : null}
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><User className="h-4 w-4" />{t('customer')}</CardTitle></CardHeader>
            <CardContent className="space-y-1.5 text-sm">
              {o.customer ? (<><Link href={`/customers/${o.customer.id}`} className="font-medium text-primary hover:underline">{o.customer.name}</Link><p className="ltr-digits text-muted">{o.customer.phone ?? '—'}</p>{o.customer.email ? <p className="ltr-digits text-muted">{o.customer.email}</p> : null}</>) : <p className="text-muted">مشتری ثبت نشده است.</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle className="flex items-center gap-2"><MapPin className="h-4 w-4" />{t('shipping')}</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              <InfoRow label={t('shippingMethod')} value={o.shippingMethod ?? '—'} />
              <InfoRow label={t('trackingCode')} value={o.trackingCode ? <span className="ltr-digits font-mono">{o.trackingCode}</span> : '—'} />
              {address.name || address.address ? (
                <div className="rounded-md bg-surface-2 p-3 text-xs leading-6 text-muted">
                  {address.name ? <p className="font-medium text-foreground">{address.name} {address.phone ? <span className="ltr-digits">· {address.phone}</span> : null}</p> : null}
                  {address.city || address.province ? <p>{[address.province, address.city].filter(Boolean).join('، ')}</p> : null}
                  {address.address ? <p>{address.address}</p> : null}
                  {address.postalCode ? <p>کد پستی: <span className="ltr-digits">{address.postalCode}</span></p> : null}
                </div>
              ) : <p className="text-muted">نشانی ثبت نشده است.</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>{t('notes')}</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              {o.notes ? <p className="whitespace-pre-line text-muted">{o.notes}</p> : <p className="text-muted">یادداشتی ثبت نشده است.</p>}
              <div className="space-y-1 border-t border-border pt-3 text-xs text-muted">
                <p>{t('created')}: {formatDate(o.createdAt, locale, true)}</p>
                {o.confirmedAt ? <p>{statusLabel('CONFIRMED', locale)}: {formatDate(o.confirmedAt, locale, true)}</p> : null}
                {o.shippedAt ? <p>{statusLabel('SHIPPED', locale)}: {formatDate(o.shippedAt, locale, true)}</p> : null}
                {o.deliveredAt ? <p>{statusLabel('DELIVERED', locale)}: {formatDate(o.deliveredAt, locale, true)}</p> : null}
                {o.cancelledAt ? <p>{statusLabel('CANCELLED', locale)}: {formatDate(o.cancelledAt, locale, true)} — {o.cancelReason}</p> : null}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={!!transition} onOpenChange={(v) => { if (!v) setTransition(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('changeStatus')}: {transition ? statusLabel(transition, locale) : ''}</DialogTitle>
            <DialogDescription>وضعیت فعلی: {statusLabel(o.status, locale)} → {transition ? statusLabel(transition, locale) : ''}{isMarketplace && transition === 'CONFIRMED' ? ' — این تغییر مستقیماً روی باسلام نیز اعمال می‌شود.' : ''}{isMarketplace && transition === 'SHIPPED' ? ' — ثبت ارسال روی باسلام انجام می‌شود و روش ارسال الزامی است.' : ''}</DialogDescription>
          </DialogHeader>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (transition && needsShippingMethod && !shippingMethod) { toast.error(t('shippingMethodRequired')); return; } if (transition) changeStatus.mutate(transition); }}>
            {transition === 'SHIPPED' ? <div className="space-y-1.5"><Label htmlFor="tr-tracking">{t('trackingCode')}</Label><Input id="tr-tracking" dir="ltr" value={tracking} onChange={(e) => setTracking(e.target.value)} /></div> : null}
            {needsShippingMethod ? (
              <div className="space-y-1.5"><Label htmlFor="tr-method">{t('shippingMethod')} (Basalam)</Label>
                <select id="tr-method" value={shippingMethod} onChange={(e) => setShippingMethod(e.target.value)} className="flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-primary" required>
                  <option value="">— انتخاب کنید —</option>{BASALAM_SHIPPING.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
            ) : null}
            <div className="space-y-1.5"><Label htmlFor="tr-note">{t('notes')}</Label><Textarea id="tr-note" value={note} onChange={(e) => setNote(e.target.value)} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setTransition(null)}>{t('cancel')}</Button><Button type="submit" variant={transition === 'CANCELLED' || transition === 'REFUNDED' ? 'destructive' : 'default'} loading={changeStatus.isPending}>{t('confirm')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('recordPayment')}</DialogTitle><DialogDescription>مبلغ باقیمانده: {formatMoney(remaining > 0n ? remaining : 0n, currency, locale)}</DialogDescription></DialogHeader>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); const amt = Number(payAmount.replace(/[^\d]/g, '')); if (!amt) { toast.error('مبلغ معتبر وارد کنید'); return; } recordPayment.mutate(); }}>
            <div className="space-y-1.5"><Label htmlFor="pay-amount">{t('amount')}</Label><Input id="pay-amount" dir="ltr" inputMode="numeric" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} /></div>
            <div className="space-y-1.5"><Label>{t('method')}</Label><Select value={payMethod} onValueChange={setPayMethod}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{PAYMENT_METHODS.map((m) => <SelectItem key={m} value={m}>{statusLabel(m, locale)}</SelectItem>)}</SelectContent></Select></div>
            <div className="space-y-1.5"><Label htmlFor="pay-ref">{t('reference')}</Label><Input id="pay-ref" dir="ltr" value={payRef} onChange={(e) => setPayRef(e.target.value)} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setPayOpen(false)}>{t('cancel')}</Button><Button type="submit" loading={recordPayment.isPending}>{t('save')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={editShipping} onOpenChange={setEditShipping}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('shipping')}</DialogTitle><DialogDescription>اطلاعات ارسال و یادداشت داخلی سفارش را ویرایش کنید.</DialogDescription></DialogHeader>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); updateShipping.mutate(); }}>
            <div className="space-y-1.5"><Label htmlFor="sh-method">{t('shippingMethod')}</Label><Input id="sh-method" value={shipMethodEdit} onChange={(e) => setShipMethodEdit(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="sh-tracking">{t('trackingCode')}</Label><Input id="sh-tracking" dir="ltr" value={trackingEdit} onChange={(e) => setTrackingEdit(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="sh-notes">{t('notes')}</Label><Textarea id="sh-notes" value={notesEdit} onChange={(e) => setNotesEdit(e.target.value)} /></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setEditShipping(false)}>{t('cancel')}</Button><Button type="submit" loading={updateShipping.isPending}>{t('save')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3"><span className="text-muted">{label}</span><span>{value}</span></div>;
}
