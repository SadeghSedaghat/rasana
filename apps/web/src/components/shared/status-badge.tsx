'use client';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { useAuth } from '@/components/providers';
import { statusLabel } from '@/lib/i18n';

const VARIANT: Record<string, BadgeProps['variant']> = {
  PENDING: 'warning', CONFIRMED: 'default', PROCESSING: 'default', SHIPPED: 'default', DELIVERED: 'success', CANCELLED: 'destructive', REFUNDED: 'secondary',
  DRAFT: 'secondary', ACTIVE: 'success', ARCHIVED: 'secondary',
  UNPAID: 'warning', PAID: 'success', FAILED: 'destructive',
  QUEUED: 'secondary', RUNNING: 'default', COMPLETED: 'success', PARTIALLY_COMPLETED: 'warning',
  CONNECTED: 'success', ERROR: 'destructive', DISCONNECTED: 'secondary', PENDING_AUTH: 'warning',
  SUSPENDED: 'destructive', REVOKED: 'secondary', EXPIRED: 'secondary', ACCEPTED: 'success',
  OWNER: 'default', ADMIN: 'default', MANAGER: 'default', OPERATOR: 'secondary', VIEWER: 'secondary',
};

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const { locale } = useAuth();
  return <Badge variant={VARIANT[status] ?? 'secondary'} className={className}>{statusLabel(status, locale)}</Badge>;
}
