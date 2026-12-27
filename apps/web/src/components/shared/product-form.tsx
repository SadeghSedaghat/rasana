'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { useAuth } from '@/components/providers';
import { FormField } from '@/components/shared/auth-layout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import type { Category, Product } from '@/lib/types';

const digits = (v: string) => v.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[^\d]/g, '');
const intString = z.string().refine((v) => /^\d+$/.test(digits(v)), 'عدد صحیح نامنفی وارد کنید');

const variantSchema = z.object({
  id: z.string().optional(),
  name: z.string().max(160).optional(),
  sku: z.string().trim().min(1, 'SKU الزامی است').max(64).regex(/^[A-Za-z0-9._-]+$/, 'فقط حروف، عدد، نقطه، خط تیره و زیرخط'),
  price: z.string().optional(),
  stock: intString,
  attributes: z.string().optional(),
});

const schema = z.object({
  name: z.string().trim().min(2, 'نام محصول حداقل ۲ حرف').max(200),
  sku: z.string().trim().min(1, 'SKU الزامی است').max(64).regex(/^[A-Za-z0-9._-]+$/, 'فقط حروف، عدد، نقطه، خط تیره و زیرخط'),
  barcode: z.string().trim().max(64).optional(),
  categoryId: z.string().optional(),
  shortDescription: z.string().trim().max(300).optional(),
  description: z.string().trim().max(5000).optional(),
  price: intString,
  compareAtPrice: z.string().optional(),
  costPrice: z.string().optional(),
  stock: intString,
  lowStockThreshold: intString,
  status: z.enum(['DRAFT', 'ACTIVE', 'ARCHIVED']),
  weight: z.string().optional(),
  variants: z.array(variantSchema).max(20),
});
type FormValues = z.infer<typeof schema>;

function toNum(v: string | undefined): number | undefined {
  if (v === undefined || v === '') return undefined;
  const d = digits(v);
  return d === '' ? undefined : Number(d);
}

export function ProductForm({ product }: { product?: Product }) {
  const { t, activeOrg } = useAuth();
  const router = useRouter();
  const { data: categories } = useQuery({ queryKey: ['categories', activeOrg?.id], queryFn: async () => (await api.get<Category[]>('/categories')).data, enabled: !!activeOrg });

  const defaults: FormValues = product ? {
    name: product.name, sku: product.sku, barcode: product.barcode ?? '', categoryId: product.category?.id ?? '', shortDescription: product.shortDescription ?? '', description: product.description ?? '',
    price: String(product.price), compareAtPrice: product.compareAtPrice ? String(product.compareAtPrice) : '', costPrice: product.costPrice ? String(product.costPrice) : '', stock: String(product.stock),
    lowStockThreshold: String(product.lowStockThreshold), status: product.status, weight: product.weight != null ? String(product.weight) : '',
    variants: (product.variants ?? []).map((v) => ({ id: v.id, name: v.name, sku: v.sku, price: v.price ?? '', stock: String(v.stock), attributes: Array.isArray(v.attributes) ? (v.attributes as { property: string; value: string }[]).map((a) => `${a.property}: ${a.value}`).join(', ') : '' })),
  } : { name: '', sku: '', barcode: '', categoryId: '', shortDescription: '', description: '', price: '', compareAtPrice: '', costPrice: '', stock: '0', lowStockThreshold: '5', status: 'DRAFT', weight: '', variants: [] };

  const { register, handleSubmit, control, setValue, watch, formState: { errors, isSubmitting } } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: defaults });
  const { fields, append, remove } = useFieldArray({ control, name: 'variants' });
  const categoryId = watch('categoryId');
  const status = watch('status');
  const hasVariants = fields.length > 0;

  useEffect(() => { /* keep RHF defaults in sync when the product query resolves */ }, [product]);

  const onSubmit = async (values: FormValues) => {
    const payload: Record<string, unknown> = {
      name: values.name, sku: values.sku.toUpperCase(), categoryId: values.categoryId || undefined, shortDescription: values.shortDescription || undefined, description: values.description || undefined,
      price: Number(digits(values.price)), stock: Number(digits(values.stock)), lowStockThreshold: Number(digits(values.lowStockThreshold)), status: values.status,
      ...(values.barcode ? { barcode: values.barcode } : {}),
      ...(toNum(values.compareAtPrice) !== undefined ? { compareAtPrice: toNum(values.compareAtPrice) } : {}),
      ...(toNum(values.costPrice) !== undefined ? { costPrice: toNum(values.costPrice) } : {}),
      ...(toNum(values.weight) !== undefined ? { weight: toNum(values.weight) } : {}),
      ...(hasVariants ? { variants: values.variants.map((v) => ({ ...(v.id ? { id: v.id } : {}), ...(v.name ? { name: v.name } : {}), sku: v.sku.toUpperCase(), stock: Number(digits(v.stock)), ...(toNum(v.price) !== undefined ? { price: toNum(v.price) } : {}), ...(v.attributes ? { attributes: v.attributes.split(',').map((a) => a.trim()).filter(Boolean) } : {}) })) } : {}),
    };
    try {
      if (product) {
        await api.patch(`/products/${product.id}`, payload);
        toast.success(t('saved'));
        router.push(`/products/${product.id}`);
      } else {
        const res = await api.post<Product>('/products', payload);
        toast.success(t('created'));
        router.push(`/products/${res.data.id}`);
      }
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="grid gap-4 lg:grid-cols-3" noValidate>
      <div className="space-y-4 lg:col-span-2">
        <Card>
          <CardHeader><CardTitle>اطلاعات پایه</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><FormField label={t('name')} htmlFor="name" error={errors.name?.message}><Input id="name" aria-invalid={!!errors.name} {...register('name')} /></FormField></div>
            <FormField label={t('sku')} htmlFor="sku" error={errors.sku?.message}><Input id="sku" dir="ltr" className="font-mono" aria-invalid={!!errors.sku} {...register('sku')} /></FormField>
            <FormField label={t('barcode')} htmlFor="barcode" error={errors.barcode?.message}><Input id="barcode" dir="ltr" {...register('barcode')} /></FormField>
            <FormField label={t('category')} htmlFor="categoryId" error={errors.categoryId?.message}>
              <Select value={categoryId || 'none'} onValueChange={(v) => setValue('categoryId', v === 'none' ? '' : v)}>
                <SelectTrigger id="categoryId"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="none">بدون دسته‌بندی</SelectItem>{(categories ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.name}{c.externalProvider ? ' (باسلام)' : ''}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            <FormField label={t('status')} htmlFor="status" error={errors.status?.message}>
              <Select value={status} onValueChange={(v) => setValue('status', v as FormValues['status'])}>
                <SelectTrigger id="status"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="DRAFT">{t('draft')}</SelectItem><SelectItem value="ACTIVE">{t('active')}</SelectItem><SelectItem value="ARCHIVED">{t('archived')}</SelectItem></SelectContent>
              </Select>
            </FormField>
            <div className="sm:col-span-2"><FormField label={t('shortDescription')} htmlFor="shortDescription" error={errors.shortDescription?.message}><Input id="shortDescription" {...register('shortDescription')} /></FormField></div>
            <div className="sm:col-span-2"><FormField label={t('description')} htmlFor="description" error={errors.description?.message}><Textarea id="description" rows={6} {...register('description')} /></FormField></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex-row items-center justify-between"><CardTitle>{t('variants')}</CardTitle><Button type="button" size="sm" variant="outline" onClick={() => append({ sku: '', stock: '0', price: '', name: '', attributes: '' })}><Plus />{t('addVariant')}</Button></CardHeader>
          <CardContent className="space-y-3">
            {fields.length === 0 ? <p className="text-sm text-muted">این محصول بدون تنوع است. با افزودن تنوع، موجودی محصول از جمع موجودی تنوع‌ها محاسبه می‌شود.</p> : fields.map((field, idx) => (
              <div key={field.id} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-12">
                <div className="sm:col-span-3"><Input placeholder="نام تنوع" aria-label="variant name" {...register(`variants.${idx}.name`)} /></div>
                <div className="sm:col-span-3"><Input placeholder="SKU" dir="ltr" aria-label="variant sku" aria-invalid={!!errors.variants?.[idx]?.sku} {...register(`variants.${idx}.sku`)} />{errors.variants?.[idx]?.sku ? <p className="field-error">{errors.variants[idx]?.sku?.message}</p> : null}</div>
                <div className="sm:col-span-2"><Input placeholder="قیمت" dir="ltr" inputMode="numeric" aria-label="variant price" {...register(`variants.${idx}.price`)} /></div>
                <div className="sm:col-span-2"><Input placeholder="موجودی" dir="ltr" inputMode="numeric" aria-label="variant stock" aria-invalid={!!errors.variants?.[idx]?.stock} {...register(`variants.${idx}.stock`)} /></div>
                <div className="flex sm:col-span-2"><Input placeholder="رنگ: قرمز" aria-label="variant attributes" {...register(`variants.${idx}.attributes`)} /><Button type="button" size="icon" variant="ghost" className="ms-1 text-error" onClick={() => remove(idx)} aria-label="remove variant"><Trash2 /></Button></div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4">
        <Card>
          <CardHeader><CardTitle>قیمت و موجودی</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <FormField label={`${t('price')} (تومان)`} htmlFor="price" error={errors.price?.message}><Input id="price" dir="ltr" inputMode="numeric" aria-invalid={!!errors.price} {...register('price')} /></FormField>
            <div className="grid grid-cols-2 gap-3">
              <FormField label={t('compareAtPrice')} htmlFor="compareAtPrice" error={errors.compareAtPrice?.message}><Input id="compareAtPrice" dir="ltr" inputMode="numeric" {...register('compareAtPrice')} /></FormField>
              <FormField label={t('costPrice')} htmlFor="costPrice" error={errors.costPrice?.message}><Input id="costPrice" dir="ltr" inputMode="numeric" {...register('costPrice')} /></FormField>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <FormField label={t('stock')} htmlFor="stock" error={errors.stock?.message} hint={hasVariants ? 'از تنوع‌ها محاسبه می‌شود' : undefined}><Input id="stock" dir="ltr" inputMode="numeric" disabled={hasVariants} aria-invalid={!!errors.stock} {...register('stock')} /></FormField>
              <FormField label={t('lowStockThreshold')} htmlFor="lowStockThreshold" error={errors.lowStockThreshold?.message}><Input id="lowStockThreshold" dir="ltr" inputMode="numeric" aria-invalid={!!errors.lowStockThreshold} {...register('lowStockThreshold')} /></FormField>
            </div>
            <FormField label={t('weight')} htmlFor="weight" error={errors.weight?.message}><Input id="weight" dir="ltr" inputMode="numeric" {...register('weight')} /></FormField>
          </CardContent>
        </Card>
        <div className="flex gap-2">
          <Button type="submit" className="flex-1" loading={isSubmitting}>{product ? t('save') : t('create')}</Button>
          <Button type="button" variant="outline" asChild><Link href={product ? `/products/${product.id}` : '/products'}>{t('cancel')}</Link></Button>
        </div>
      </div>
    </form>
  );
}
