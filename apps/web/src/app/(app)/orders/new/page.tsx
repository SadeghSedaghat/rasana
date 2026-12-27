'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Plus, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { PageHeader } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import type { Customer, OrderDetail, Product } from '@/lib/types';
import { formatMoney, formatNumber } from '@/lib/utils';

interface Line { productId: string; name: string; sku: string; unitPrice: string; available: number; quantity: number; variantId?: string; variantName?: string }

export default function NewOrderPage() {
  const { t, locale, activeOrg } = useAuth();
  const router = useRouter();
  const [productSearch, setProductSearch] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [customerId, setCustomerId] = useState('none');
  const [shippingMethod, setShippingMethod] = useState('پست پیشتاز');
  const [shippingTotal, setShippingTotal] = useState('0');
  const [discountTotal, setDiscountTotal] = useState('0');
  const [notes, setNotes] = useState('');
  const [confirmNow, setConfirmNow] = useState(false);
  const [addr, setAddr] = useState({ name: '', phone: '', city: '', address: '', postalCode: '' });

  const products = useQuery({ queryKey: ['order-product-picker', activeOrg?.id, productSearch], queryFn: async () => (await api.get<Product[]>('/products', { search: productSearch || undefined, status: 'ACTIVE', perPage: 8 })).data, enabled: !!activeOrg });
  const customers = useQuery({ queryKey: ['customer-picker', activeOrg?.id], queryFn: async () => (await api.get<Customer[]>('/customers', { perPage: 100 })).data, enabled: !!activeOrg });
  const currency = (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT';

  const subtotal = useMemo(() => lines.reduce((s, l) => s + Number(l.unitPrice) * l.quantity, 0), [lines]);
  const shipping = Number(shippingTotal.replace(/[^\d]/g, '')) || 0;
  const discount = Number(discountTotal.replace(/[^\d]/g, '')) || 0;
  const total = Math.max(0, subtotal - discount) + shipping;

  const addProduct = (p: Product) => {
    if (p.variants && p.variants.length > 0) {
      for (const v of p.variants) {
        setLines((prev) => prev.some((l) => l.variantId === v.id) ? prev : [...prev, { productId: p.id, variantId: v.id, variantName: v.name, name: p.name, sku: v.sku, unitPrice: v.price ?? p.price, available: v.stock, quantity: 1 }]);
      }
    } else {
      setLines((prev) => prev.some((l) => l.productId === p.id && !l.variantId) ? prev.map((l) => l.productId === p.id && !l.variantId ? { ...l, quantity: l.quantity + 1 } : l) : [...prev, { productId: p.id, name: p.name, sku: p.sku, unitPrice: p.price, available: p.stock, quantity: 1 }]);
    }
  };

  const create = useMutation({
    mutationFn: () => api.post<OrderDetail>('/orders', {
      customerId: customerId === 'none' ? undefined : customerId,
      items: lines.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity })),
      shippingMethod: shippingMethod || undefined, shippingTotal: shipping, discountTotal: discount, notes: notes || undefined, confirm: confirmNow,
      shippingAddress: Object.values(addr).some(Boolean) ? addr : undefined,
    }),
    onSuccess: (res) => { toast.success(t('orderPlaced')); router.push(`/orders/${res.data.id}`); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const submit = () => {
    if (lines.length === 0) { toast.error('حداقل یک محصول اضافه کنید'); return; }
    if (lines.some((l) => l.quantity < 1 || l.quantity > l.available)) { toast.error('تعداد واردشده از موجودی بیشتر است یا نامعتبر است'); return; }
    if (discount > subtotal) { toast.error('تخفیف نمی‌تواند بیشتر از جمع اقلام باشد'); return; }
    create.mutate();
  };

  return (
    <div>
      <PageHeader title={t('newOrder')} actions={<Button asChild variant="outline"><Link href="/orders">{t('back')}</Link></Button>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader><CardTitle>{t('selectProducts')}</CardTitle></CardHeader>
            <CardContent>
              <div className="relative mb-3"><Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" /><Input value={productSearch} onChange={(e) => setProductSearch(e.target.value)} placeholder={t('search')} className="ps-9" /></div>
              <div className="grid gap-2 sm:grid-cols-2">
                {(products.data ?? []).map((p) => (
                  <button key={p.id} type="button" onClick={() => addProduct(p)} disabled={p.stock <= 0} className="flex items-center justify-between gap-2 rounded-md border border-border bg-background p-2.5 text-start text-sm transition-colors hover:border-primary/60 disabled:cursor-not-allowed disabled:opacity-50">
                    <div className="min-w-0"><p className="truncate font-medium">{p.name}</p><p className="text-xs text-muted"><span className="ltr-digits">{p.sku}</span> · {formatMoney(p.price, currency, locale)} · {t('stock')}: {formatNumber(p.stock, locale)}</p></div>
                    <Plus className="h-4 w-4 shrink-0 text-primary" />
                  </button>
                ))}
                {products.data && products.data.length === 0 ? <p className="text-sm text-muted">محصول فعالی پیدا نشد.</p> : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>{t('items')}</CardTitle></CardHeader>
            <CardContent>
              {lines.length === 0 ? <p className="py-6 text-center text-sm text-muted">هنوز محصولی اضافه نشده است.</p> : (
                <div className="space-y-2">
                  {lines.map((l, i) => (
                    <div key={l.variantId ?? l.productId} className="grid grid-cols-12 items-center gap-2 rounded-md border border-border p-2.5 text-sm">
                      <div className="col-span-6"><p className="truncate font-medium">{l.name}{l.variantName ? ` — ${l.variantName}` : ''}</p><p className="text-xs text-muted"><span className="ltr-digits">{l.sku}</span> · موجودی: {formatNumber(l.available, locale)}</p></div>
                      <div className="col-span-3"><Input type="number" min={1} max={l.available} dir="ltr" aria-label={`quantity ${i}`} value={l.quantity} onChange={(e) => setLines((prev) => prev.map((x, xi) => xi === i ? { ...x, quantity: Math.max(1, Math.min(x.available, Number(e.target.value) || 1)) } : x))} /></div>
                      <div className="col-span-2 ltr-digits text-end text-xs">{formatMoney(Number(l.unitPrice) * l.quantity, currency, locale)}</div>
                      <div className="col-span-1 flex justify-end"><Button type="button" size="icon" variant="ghost" className="text-error" onClick={() => setLines((prev) => prev.filter((_, xi) => xi !== i))} aria-label="remove line"><Trash2 /></Button></div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>{t('customer')} و {t('shipping')}</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5"><Label>{t('customer')}</Label>
                <Select value={customerId} onValueChange={setCustomerId}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">بدون مشتری</SelectItem>{(customers.data ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}{c.phone ? ` — ${c.phone}` : ''}</SelectItem>)}</SelectContent></Select>
              </div>
              <div className="space-y-1.5"><Label htmlFor="o-ship">{t('shippingMethod')}</Label><Input id="o-ship" value={shippingMethod} onChange={(e) => setShippingMethod(e.target.value)} /></div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label htmlFor="o-shipcost">{t('shippingCost')}</Label><Input id="o-shipcost" dir="ltr" inputMode="numeric" value={shippingTotal} onChange={(e) => setShippingTotal(e.target.value)} /></div>
                <div className="space-y-1.5"><Label htmlFor="o-discount">{t('discount')}</Label><Input id="o-discount" dir="ltr" inputMode="numeric" value={discountTotal} onChange={(e) => setDiscountTotal(e.target.value)} /></div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5"><Label htmlFor="a-name">نام گیرنده</Label><Input id="a-name" value={addr.name} onChange={(e) => setAddr({ ...addr, name: e.target.value })} /></div>
                <div className="space-y-1.5"><Label htmlFor="a-phone">تلفن</Label><Input id="a-phone" dir="ltr" value={addr.phone} onChange={(e) => setAddr({ ...addr, phone: e.target.value })} /></div>
                <div className="space-y-1.5"><Label htmlFor="a-city">{t('city')}</Label><Input id="a-city" value={addr.city} onChange={(e) => setAddr({ ...addr, city: e.target.value })} /></div>
                <div className="space-y-1.5"><Label htmlFor="a-postal">{t('postalCode')}</Label><Input id="a-postal" dir="ltr" value={addr.postalCode} onChange={(e) => setAddr({ ...addr, postalCode: e.target.value })} /></div>
              </div>
              <div className="space-y-1.5"><Label htmlFor="a-address">{t('address')}</Label><Textarea id="a-address" value={addr.address} onChange={(e) => setAddr({ ...addr, address: e.target.value })} /></div>
              <div className="space-y-1.5"><Label htmlFor="o-notes">{t('notes')}</Label><Textarea id="o-notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
              <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={confirmNow} onChange={(e) => setConfirmNow(e.target.checked)} className="h-4 w-4 accent-[#6366F1]" />{t('confirmOnCreate')}</label>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="space-y-1.5 pt-5 text-sm">
              <div className="flex justify-between"><span className="text-muted">{t('subtotal')}</span><span className="ltr-digits">{formatMoney(subtotal, currency, locale)}</span></div>
              <div className="flex justify-between"><span className="text-muted">{t('discount')}</span><span className="ltr-digits">−{formatMoney(discount, currency, locale)}</span></div>
              <div className="flex justify-between"><span className="text-muted">{t('shippingCost')}</span><span className="ltr-digits">{formatMoney(shipping, currency, locale)}</span></div>
              <div className="flex justify-between border-t border-border pt-2 text-base font-semibold"><span>{t('total')}</span><span className="ltr-digits" data-testid="order-total">{formatMoney(total, currency, locale)}</span></div>
              <p className="text-xs text-muted">قیمت‌ها از کاتالوگ سرور خوانده می‌شوند و قابل دستکاری از سمت مرورگر نیستند.</p>
              <Button className="mt-2 w-full" onClick={submit} loading={create.isPending} data-testid="create-order">{t('createOrder')}</Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
