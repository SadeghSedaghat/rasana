'use client';
import { useQuery } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useAuth } from '@/components/providers';
import { ProductForm } from '@/components/shared/product-form';
import { ErrorState, PageHeader } from '@/components/shared/states';
import { Skeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import type { Product } from '@/lib/types';

export default function EditProductPage() {
  const { id } = useParams<{ id: string }>();
  const { t, activeOrg } = useAuth();
  const query = useQuery({ queryKey: ['product', activeOrg?.id, id], queryFn: async () => (await api.get<Product>(`/products/${id}`)).data, enabled: !!activeOrg && !!id });
  return (
    <div>
      <PageHeader title={t('editProduct')} />
      {query.isLoading ? <div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-96 lg:col-span-2" /><Skeleton className="h-64" /></div> : null}
      {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} retryLabel={t('retry')} /> : null}
      {query.data ? <ProductForm key={query.data.id} product={query.data} /> : null}
    </div>
  );
}
