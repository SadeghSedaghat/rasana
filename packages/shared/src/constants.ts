export const BASALAM_SCOPES = [
  'vendor.product.read',
  'vendor.product.write',
  'vendor.parcel.read',
  'vendor.parcel.write',
  'vendor.profile.read',
] as const;

/**
 * Shipping method codes accepted by POST /v1/vendor-parcels/{parcel_id}/set-posted.
 * Source: Basalam Gateway OpenAPI 3.1 — order_processing_20624a_PostedOrderRequestV3.
 */
export const BASALAM_SHIPPING_METHODS = {
  SPECIAL: 3197,
  EXPRESS: 3198,
  COURIER: 3259,
  TRANSIT: 5137,
  TIPAX: 4040,
  MAHEX: 6102,
  CHAPAR: 6101,
  AMADAST: 6110,
  DECA: 6111,
  CHEETA: 6112,
  BOXIT: 6113,
  SALAM_RESAN: 6114,
  DIGIEXPRESS: 7058,
  TOPIN: 7059,
  PARSI: 7060,
  PINEX: 7061,
  SALAM_GATE: 7062,
  IREX: 7075,
  POSTEX: 7076,
} as const;

export type BasalamShippingMethodName = keyof typeof BASALAM_SHIPPING_METHODS;

export const BASALAM_SHIPPING_METHOD_OPTIONS: { value: BasalamShippingMethodName; label: string }[] = [
  { value: 'SPECIAL', label: 'SPECIAL (ویژه)' },
  { value: 'EXPRESS', label: 'EXPRESS (پیشتاز)' },
  { value: 'COURIER', label: 'COURIER (پیک)' },
  { value: 'TRANSIT', label: 'TRANSIT' },
  { value: 'TIPAX', label: 'TIPAX (تیپاکس)' },
  { value: 'MAHEX', label: 'MAHEX (ماهکس)' },
  { value: 'CHAPAR', label: 'CHAPAR (چاپار)' },
  { value: 'AMADAST', label: 'AMADAST' },
  { value: 'DECA', label: 'DECA' },
  { value: 'CHEETA', label: 'CHEETA' },
  { value: 'BOXIT', label: 'BOXIT' },
  { value: 'SALAM_RESAN', label: 'SALAM_RESAN' },
  { value: 'DIGIEXPRESS', label: 'DIGIEXPRESS' },
  { value: 'TOPIN', label: 'TOPIN' },
  { value: 'PARSI', label: 'PARSI' },
  { value: 'PINEX', label: 'PINEX' },
  { value: 'SALAM_GATE', label: 'SALAM_GATE' },
  { value: 'IREX', label: 'IREX' },
  { value: 'POSTEX', label: 'POSTEX' },
];

export const CURRENCIES = ['IRT', 'IRR', 'USD', 'EUR'] as const;

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/** Public status of integration capabilities — used by UI to display unsupported features honestly. */
export const BASALAM_UNSUPPORTED_FEATURES = [
  {
    feature: 'Token revocation',
    detail: 'Basalam does not document a token revocation endpoint. Disconnecting in Rasana deletes the stored tokens locally; revoke access from your Basalam account if needed.',
  },
  {
    feature: 'PKCE',
    detail: 'The Basalam authorization-code flow does not document PKCE. Rasana sends the documented parameters only.',
  },
  {
    feature: 'Order creation / cancellation via API',
    detail: 'The Basalam vendor API allows confirming (preparation) and shipping (posting) parcels, but not creating or cancelling orders.',
  },
  {
    feature: 'Product deletion via API',
    detail: 'No vendor product-delete endpoint is documented. Rasana can unpublish a product on Basalam by setting its status to unpublished.',
  },
] as const;
