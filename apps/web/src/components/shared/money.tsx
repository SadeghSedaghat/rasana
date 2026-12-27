'use client';
import { useAuth } from '@/components/providers';
import { formatMoney } from '@/lib/utils';

export function Money({ value, currency, className }: { value: string | number | null | undefined; currency?: string; className?: string }) {
  const { locale, activeOrg } = useAuth();
  return <span className={className}>{formatMoney(value, currency ?? (activeOrg as unknown as { currency?: string } | null)?.currency ?? 'IRT', locale)}</span>;
}
