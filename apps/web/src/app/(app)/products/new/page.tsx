'use client';
import { useAuth } from '@/components/providers';
import { ProductForm } from '@/components/shared/product-form';
import { PageHeader } from '@/components/shared/states';

export default function NewProductPage() {
  const { t } = useAuth();
  return (<div><PageHeader title={t('newProduct')} /><ProductForm /></div>);
}
