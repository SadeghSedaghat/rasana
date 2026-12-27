/**
 * Order lifecycle state machine.
 *
 * PENDING ──► CONFIRMED ──► PROCESSING ──► SHIPPED ──► DELIVERED
 *    │            │              │             │
 *    └────────────┴──────────────┴─────────────┴──────► CANCELLED
 * CONFIRMED / PROCESSING / SHIPPED / DELIVERED ──────────► REFUNDED
 *
 * Rules:
 *  - Transitions are explicit and validated server-side.
 *  - CANCELLED and REFUNDED are terminal.
 *  - DELIVERED can only be reached from SHIPPED.
 *  - REFUNDED can only be reached after payment was captured (enforced in service layer).
 */

export const ORDER_STATUSES = [
  'PENDING',
  'CONFIRMED',
  'PROCESSING',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'REFUNDED',
] as const;

export type OrderStatusValue = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatusValue, { en: string; fa: string }> = {
  PENDING: { en: 'Pending', fa: 'در انتظار' },
  CONFIRMED: { en: 'Confirmed', fa: 'تأیید شده' },
  PROCESSING: { en: 'Processing', fa: 'در حال پردازش' },
  SHIPPED: { en: 'Shipped', fa: 'ارسال شده' },
  DELIVERED: { en: 'Delivered', fa: 'تحویل شده' },
  CANCELLED: { en: 'Cancelled', fa: 'لغو شده' },
  REFUNDED: { en: 'Refunded', fa: 'مسترد شده' },
};

export const ORDER_TRANSITIONS: Record<OrderStatusValue, OrderStatusValue[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'CANCELLED', 'REFUNDED'],
  PROCESSING: ['SHIPPED', 'CANCELLED', 'REFUNDED'],
  SHIPPED: ['DELIVERED', 'CANCELLED', 'REFUNDED'],
  DELIVERED: ['REFUNDED'],
  CANCELLED: [],
  REFUNDED: [],
};

/** Transitions that require the ORDERS_CANCEL permission (rather than ORDERS_UPDATE). */
export const CANCELLATION_TARGETS: OrderStatusValue[] = ['CANCELLED', 'REFUNDED'];

export function canTransitionOrder(from: OrderStatusValue, to: OrderStatusValue): boolean {
  return ORDER_TRANSITIONS[from]?.includes(to) ?? false;
}

export function allowedOrderTransitions(from: OrderStatusValue): OrderStatusValue[] {
  return ORDER_TRANSITIONS[from] ?? [];
}

export function isTerminalOrderStatus(status: OrderStatusValue): boolean {
  return ORDER_TRANSITIONS[status]?.length === 0;
}

/**
 * Inventory effects of entering a status. Stock is decremented when an order is
 * confirmed (reserved → committed) and restored when it is cancelled/refunded.
 * Manual orders that are created already CONFIRMED apply the same effect at creation.
 */
export function inventoryEffectOnTransition(from: OrderStatusValue, to: OrderStatusValue): 'decrement' | 'restore' | null {
  if (from === 'PENDING' && to === 'CONFIRMED') return 'decrement';
  if ((from === 'CONFIRMED' || from === 'PROCESSING' || from === 'SHIPPED') && (to === 'CANCELLED' || to === 'REFUNDED')) {
    return 'restore';
  }
  return null;
}

// ---------------------------------------------------------------------------
// External marketplace status mapping (provider-neutral contract: each adapter
// exposes its own mapping helper; the sync engine only speaks OrderStatusValue).
// ---------------------------------------------------------------------------

/** Numeric status ids documented on GET /v1/vendor-parcels (Basalam OpenAPI). */
export const BASALAM_PARCEL_STATUS_IDS = {
  NEW_ORDER: 3739,
  PREPARATION_IN_PROGRESS: 3237,
  POSTED: 3238,
  WRONG_TRACKING_CODE: 5017,
  PRODUCT_IS_NOT_DELIVERED: 3572,
  PROBLEM_IS_REPORTED: 3740,
  CUSTOMER_CANCEL_REQUEST_FROM_CUSTOMER: 4633,
  OVERDUE_AGREEMENT_REQUEST_FROM_VENDOR: 5075,
  SATISFIED: 3195,
  DEFINITIVE_DISSATISFACTION: 3233,
  CANCEL: 3067,
  VENDOR_CANCEL_REQUEST: 6440,
} as const;

/**
 * Maps a Basalam parcel status id to Rasana's order status.
 * Statuses that do not have a direct equivalent return null — the sync engine then
 * keeps the current local status and only records the external status label.
 */
export function mapBasalamParcelStatus(code: string | number | null | undefined): OrderStatusValue | null {
  const id = Number(code);
  switch (id) {
    case BASALAM_PARCEL_STATUS_IDS.NEW_ORDER:
      return 'PENDING';
    case BASALAM_PARCEL_STATUS_IDS.PREPARATION_IN_PROGRESS:
      return 'CONFIRMED';
    case BASALAM_PARCEL_STATUS_IDS.POSTED:
    case BASALAM_PARCEL_STATUS_IDS.WRONG_TRACKING_CODE:
      return 'SHIPPED';
    case BASALAM_PARCEL_STATUS_IDS.SATISFIED:
      return 'DELIVERED';
    case BASALAM_PARCEL_STATUS_IDS.DEFINITIVE_DISSATISFACTION:
      return 'REFUNDED';
    case BASALAM_PARCEL_STATUS_IDS.CANCEL:
      return 'CANCELLED';
    default:
      return null;
  }
}

const STATUS_RANK: Record<OrderStatusValue, number> = {
  PENDING: 0,
  CONFIRMED: 1,
  PROCESSING: 2,
  SHIPPED: 3,
  DELIVERED: 4,
  CANCELLED: 5,
  REFUNDED: 5,
};

/**
 * Decides which status wins when an external system reports `incoming`.
 * - Local terminal states (CANCELLED / REFUNDED) are never overwritten by a non-terminal remote state.
 * - Remote terminal states always win.
 * - Otherwise the further-along status wins (no regressions from out-of-order syncs).
 */
export function resolveSyncedOrderStatus(current: OrderStatusValue, incoming: OrderStatusValue | null): OrderStatusValue {
  if (!incoming) return current;
  if (current === 'CANCELLED' || current === 'REFUNDED') {
    return incoming === 'CANCELLED' || incoming === 'REFUNDED' ? incoming : current;
  }
  if (incoming === 'CANCELLED' || incoming === 'REFUNDED') return incoming;
  return STATUS_RANK[incoming] > STATUS_RANK[current] ? incoming : current;
}
