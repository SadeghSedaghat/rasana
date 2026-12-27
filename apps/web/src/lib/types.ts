export interface ApiEnvelope<T> { success: boolean; data: T; meta?: Record<string, unknown> & { page?: number; perPage?: number; total?: number; totalPages?: number } }
export interface Paginated<T> { items: T[]; meta: { page: number; perPage: number; total: number; totalPages: number; [k: string]: unknown } }

export interface User { id: string; email: string; name: string; locale: string; emailVerified: boolean; avatarUrl?: string | null; createdAt?: string }
export interface Membership { id: string; name: string; slug: string; role: RoleName; description?: string | null; memberCount?: number }
export type RoleName = 'OWNER' | 'ADMIN' | 'MANAGER' | 'OPERATOR' | 'VIEWER';

export interface Me extends User { organizations: Membership[] }

export interface Category { id: string; name: string; slug: string; description?: string | null; parentId?: string | null; sortOrder?: number; externalId?: string | null; externalProvider?: string | null; productCount?: number }

export interface Product {
  id: string; name: string; sku: string; price: string; stock: number; lowStockThreshold: number; isLowStock: boolean; status: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
  shortDescription?: string | null; description?: string | null; category: { id: string; name: string; externalId?: string | null } | null; image: { id: string; url: string; alt?: string | null } | null; variantCount: number;
  createdAt: string; updatedAt: string; compareAtPrice?: string | null; costPrice?: string | null; weight?: number | null; barcode?: string | null;
  images?: { id: string; url: string; alt?: string | null; isPrimary: boolean; sortOrder: number }[];
  variants?: { id: string; name: string; sku: string; price: string | null; stock: number; attributes: unknown; externalId?: string | null; isActive: boolean }[];
  externalId?: string | null; externalStatus?: string | null; lastSyncedAt?: string | null; orderItemCount?: number; inventoryTransactionCount?: number;
}
export interface InventoryTx { id: string; type: string; quantity: number; balanceAfter: number; reason?: string | null; referenceType?: string | null; referenceId?: string | null; createdAt: string }

export type OrderStatus = 'PENDING' | 'CONFIRMED' | 'PROCESSING' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'REFUNDED';
export type PaymentStatus = 'UNPAID' | 'PAID' | 'FAILED' | 'REFUNDED';
export interface OrderListItem { id: string; orderNumber: string; status: OrderStatus; paymentStatus: PaymentStatus; source: string; externalStatus?: string | null; customer: { id: string; name: string; phone?: string | null } | null; total: string; currency: string; itemCount: number; placedAt: string; createdAt: string }
export interface OrderDetail {
  id: string; orderNumber: string; status: OrderStatus; paymentStatus: PaymentStatus; source: string; externalId?: string | null; externalStatus?: string | null;
  subtotal: string; discountTotal: string; shippingTotal: string; taxTotal: string; total: string; amountPaid: string; currency: string;
  shippingMethod?: string | null; shippingCity?: string | null; shippingAddress?: Record<string, string | null> | null; trackingCode?: string | null; notes?: string | null;
  placedAt: string; confirmedAt?: string | null; shippedAt?: string | null; deliveredAt?: string | null; cancelledAt?: string | null; cancelReason?: string | null; createdAt: string; updatedAt: string;
  customer: { id: string; name: string; phone?: string | null; email?: string | null; city?: string | null } | null;
  items: { id: string; productId?: string | null; name: string; sku?: string | null; unitPrice: string; quantity: number; total: string; productDeleted?: boolean }[];
  payments: { id: string; amount: string; method: string; status: string; reference?: string | null; paidAt?: string | null; createdAt: string }[];
  statusHistory: { id: string; fromStatus?: OrderStatus | null; toStatus: OrderStatus; note?: string | null; changedBy?: string | null; createdAt: string }[];
  allowedTransitions: OrderStatus[];
}

export interface Customer { id: string; name: string; phone?: string | null; email?: string | null; city?: string | null; province?: string | null; totalSpent: string; orderCount: number; lastOrderAt?: string | null; externalSource?: string | null; createdAt: string }
export interface CustomerDetail extends Customer { address?: string | null; postalCode?: string | null; notes?: string | null; averageOrderValue: string; largestOrder: string; recentOrders: { id: string; orderNumber: string; status: OrderStatus; paymentStatus: PaymentStatus; total: string; placedAt: string; source: string; itemCount: number }[] }

export interface Integration {
  id: string; provider: 'BASALAM'; name: string; authMode: 'OAUTH' | 'PERSONAL_TOKEN'; status: 'PENDING_AUTH' | 'CONNECTED' | 'ERROR' | 'DISCONNECTED';
  externalAccountId?: string | null; externalShopId?: string | null; externalShopName?: string | null; scopes: string[]; settings: Record<string, unknown>;
  lastSyncAt?: string | null; lastProductsSyncAt?: string | null; lastOrdersSyncAt?: string | null; lastError?: string | null; lastErrorAt?: string | null; connectedAt?: string | null; createdAt: string;
  credential?: { expiresAt?: string | null; lastRefreshedAt?: string | null; hasRefreshToken: boolean } | null;
  capabilities?: IntegrationCapabilities;
}
export interface IntegrationCapabilities { oauthAuthorizationCode: boolean; oauthPkce: boolean; tokenRefresh: boolean; tokenRevocation: boolean; personalAccessToken: boolean; webhooks: boolean; productCreate: boolean; productUpdate: boolean; productDelete: boolean; orderCreate: boolean; orderStatusUpdate: boolean; orderCancel: boolean; notes: { feature: string; supported: boolean; detail: string }[] }
export interface IntegrationProvider { provider: 'BASALAM'; displayName: string; capabilities: IntegrationCapabilities; oauthConfigured: boolean }
export interface SyncJob { id: string; integrationId: string; type: 'PRODUCTS' | 'ORDERS' | 'FULL'; status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'PARTIALLY_COMPLETED' | 'FAILED' | 'CANCELLED'; trigger: string; progress: number; processed: number; createdCount: number; updatedCount: number; skippedCount: number; failedCount: number; errorMessage?: string | null; attempts: number; queuedAt: string; startedAt?: string | null; finishedAt?: string | null }
export interface SyncLog { id: string; syncJobId?: string | null; integrationId?: string | null; level: 'INFO' | 'WARN' | 'ERROR'; message: string; context: Record<string, unknown>; entityType?: string | null; entityId?: string | null; createdAt: string }

export interface Member { id: string; userId: string; name: string; email: string; avatarUrl?: string | null; role: RoleName; status: 'ACTIVE' | 'SUSPENDED'; joinedAt: string; lastLoginAt?: string | null; emailVerified: boolean }
export interface Invitation { id: string; email: string; role: RoleName; status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED'; invitedBy: string; expiresAt: string; createdAt: string }
export interface NotificationItem { id: string; type: string; title: string; body: string; link?: string | null; read: boolean; readAt?: string | null; createdAt: string }
export interface AuditEntry { id: string; action: string; entityType?: string | null; entityId?: string | null; actorEmail?: string | null; actorName?: string | null; actorUserId?: string | null; ip?: string | null; userAgent?: string | null; metadata: Record<string, unknown>; createdAt: string }
export interface OrgSettings { timezone: string; locale: string; currency: string; lowStockThreshold: number; orderPrefix: string; notifyOnNewOrder: boolean; notifyOnLowStock: boolean; notifyOnSyncFailure: boolean }
export interface OrgDetails { id: string; name: string; slug: string; description?: string | null; currency: string; locale: string; timezone: string; createdAt: string; counts: { members: number; products: number; orders: number; customers: number } }

export interface DashboardData {
  range: { from: string; to: string; days: number };
  kpis: {
    revenue: { value: string; previous: string; count: number }; orders: { value: number; previous: number }; averageOrderValue: { value: string; previous: string };
    products: { value: number; active: number; lowStock: number }; customers: { value: number; previous: number }; pendingOrders: number; inventoryValue: string;
  };
  revenueSeries: { date: string; revenue: string; orders: number }[];
  statusDistribution: { status: OrderStatus; count: number; total: string }[];
  paymentDistribution: { status: string; count: number; total: string }[];
  recentOrders: { id: string; orderNumber: string; status: OrderStatus; paymentStatus: PaymentStatus; total: string; placedAt: string; source: string; customer: { name: string } | null }[];
  recentActivity: { id: string; action: string; entityType?: string | null; entityId?: string | null; actorEmail?: string | null; createdAt: string }[];
  integrations: { id: string; provider: string; name: string; status: string; shopName?: string | null; lastSyncAt?: string | null; lastError?: string | null; lastErrorAt?: string | null }[];
}
