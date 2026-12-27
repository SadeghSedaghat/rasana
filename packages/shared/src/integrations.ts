/**
 * Provider-independent integration contracts.
 *
 * Every external marketplace adapter implements `IntegrationProviderAdapter`.
 * Core business logic (sync orchestration, persistence, notifications) only talks
 * to this interface — adding a new provider means adding a new adapter and
 * registering it, without touching the core modules.
 */

export const INTEGRATION_PROVIDERS = ['BASALAM'] as const;
export type IntegrationProviderName = (typeof INTEGRATION_PROVIDERS)[number];

export interface IntegrationCapabilities {
  oauthAuthorizationCode: boolean;
  oauthPkce: boolean;
  tokenRefresh: boolean;
  tokenRevocation: boolean;
  personalAccessToken: boolean;
  webhooks: boolean;
  productCreate: boolean;
  productUpdate: boolean;
  productDelete: boolean;
  orderCreate: boolean;
  orderStatusUpdate: boolean;
  orderCancel: boolean;
  /** Human-readable notes about unsupported capabilities, shown in the UI. */
  notes: { feature: string; supported: boolean; detail: string }[];
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  tokenType: string;
  /** Absolute expiry time; null when the provider does not return expires_in. */
  expiresAt: Date | null;
  scopes?: string[];
}

export interface AuthorizeUrlParams {
  clientId: string;
  redirectUri: string;
  state: string;
  scopes: string[];
  codeChallenge?: string;
  codeChallengeMethod?: 'S256';
}

export interface ExchangeCodeParams {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  codeVerifier?: string;
}

export interface RefreshParams {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface ExternalAccount {
  externalAccountId: string;
  displayName: string;
  username?: string;
  /** Vendor/shop id used for vendor-scoped endpoints (e.g. Basalam vendor.id). */
  externalShopId?: string;
  shopName?: string;
}

export interface ExternalCategory {
  externalId: string;
  title: string;
  parentExternalId?: string;
}

export interface ExternalProduct {
  externalId: string;
  title: string;
  sku?: string;
  price: number;
  primaryPrice?: number | null;
  stock: number;
  categoryExternalId?: string;
  statusName?: string;
  statusValue?: string | number;
  published?: boolean;
  photoUrl?: string | null;
  photoUrls?: string[];
  brief?: string | null;
  description?: string | null;
  weight?: number | null;
  packageWeight?: number | null;
  preparationDays?: number | null;
  variants?: ExternalProductVariant[];
  raw: unknown;
}

export interface ExternalProductVariant {
  externalId?: string;
  sku?: string | null;
  price?: number | null;
  primaryPrice?: number | null;
  stock: number;
  properties: { property: string; value: string }[];
}

export interface ExternalProductListResult {
  items: ExternalProduct[];
  page: number;
  perPage: number;
  totalCount: number | null;
  totalPages: number | null;
}

export interface ExternalProductInput {
  title: string;
  price: number;
  stock: number;
  categoryExternalId?: string;
  brief?: string;
  description?: string;
  sku?: string;
  weight?: number;
  packageWeight?: number;
  preparationDays?: number;
  published?: boolean;
  photoIds?: number[];
  variants?: { primaryPrice: number; stock: number; sku?: string; properties: { property: string; value: string }[] }[];
}

export interface ExternalOrderItem {
  externalId?: string;
  title: string;
  quantity: number;
  unitPrice: number;
  total: number;
  productExternalId?: string;
  productTitle?: string;
  sku?: string;
  variantExternalId?: string;
  variantProperties?: { property: string; value: string }[];
  raw?: unknown;
}

export interface ExternalOrder {
  externalId: string;
  orderNumber: string;
  statusCode: string | number;
  statusTitle: string;
  totalItemsPrice: number;
  shippingCost?: number | null;
  total: number;
  createdAt: Date;
  paidAt?: Date | null;
  updatedAt?: Date | null;
  customer: {
    externalId?: string;
    name: string;
    phone?: string;
    city?: string;
    province?: string;
    address?: string;
    postalCode?: string;
  };
  items: ExternalOrderItem[];
  shippingMethod?: string;
  trackingCode?: string | null;
  estimateSendAt?: Date | null;
  raw: unknown;
}

export interface ExternalOrderListResult {
  items: ExternalOrder[];
  nextCursor: string | null;
}

export interface ExternalOrderDetail extends ExternalOrder {
  statusHistory?: { status: string; title: string; at?: Date }[];
}

/** Transport-level failure raised by adapters. */
export class IntegrationError extends Error {
  constructor(
    message: string,
    public readonly code:
      | 'UNAUTHORIZED'
      | 'FORBIDDEN'
      | 'NOT_FOUND'
      | 'VALIDATION'
      | 'RATE_LIMITED'
      | 'SERVER_ERROR'
      | 'NETWORK'
      | 'UNSUPPORTED'
      | 'INVALID_CREDENTIALS'
      | 'INVALID_GRANT',
    public readonly statusCode?: number,
    public readonly retryAfterSeconds?: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'IntegrationError';
  }

  get retryable(): boolean {
    return this.code === 'RATE_LIMITED' || this.code === 'SERVER_ERROR' || this.code === 'NETWORK';
  }
}

export interface AdapterContext {
  accessToken: string;
  shopId?: string;
  /** Called when the adapter refreshed tokens mid-request; persistence is handled by the orchestrator. */
  onTokensRefreshed?: (tokens: OAuthTokens) => Promise<void>;
  refresh?: () => Promise<OAuthTokens>;
}

export interface SyncProductsParams {
  page?: number;
  perPage?: number;
  updatedSince?: Date;
}

export interface SyncOrdersParams {
  cursor?: string | null;
  perPage?: number;
  createdSince?: Date;
  statuses?: (string | number)[];
}

/**
 * The provider-independent adapter interface required by the integration platform.
 * Optional methods reflect capabilities that a provider may not support.
 */
export interface IntegrationProviderAdapter {
  readonly provider: IntegrationProviderName;
  readonly displayName: string;
  readonly capabilities: IntegrationCapabilities;

  /** Returns the URL the user must visit to grant access (Authorization Code flow). */
  getAuthorizationUrl?(params: AuthorizeUrlParams): string;
  /** Exchanges an authorization code for tokens (server-side only). */
  exchangeCodeForTokens?(params: ExchangeCodeParams): Promise<OAuthTokens>;
  /** Refreshes tokens using the documented refresh mechanism, if supported. */
  refreshCredentials?(params: RefreshParams): Promise<OAuthTokens>;
  /** Revokes tokens at the provider, if supported. */
  revokeCredentials?(ctx: AdapterContext): Promise<void>;

  /** Identity + shop associated with the credentials. */
  authenticate(ctx: AdapterContext): Promise<ExternalAccount>;
  getStore(ctx: AdapterContext): Promise<ExternalAccount>;
  getCategories(ctx: AdapterContext): Promise<ExternalCategory[]>;

  getProducts(ctx: AdapterContext, params?: SyncProductsParams): Promise<ExternalProductListResult>;
  getProduct?(ctx: AdapterContext, externalId: string): Promise<ExternalProduct>;
  createProduct?(ctx: AdapterContext, input: ExternalProductInput): Promise<ExternalProduct>;
  updateProduct?(ctx: AdapterContext, externalId: string, input: Partial<ExternalProductInput>): Promise<ExternalProduct>;
  /** Provider-side removal; if unsupported, orchestrator falls back to unpublish where possible. */
  deleteProduct?(ctx: AdapterContext, externalId: string): Promise<void>;
  uploadProductImage?(ctx: AdapterContext, file: { buffer: Buffer; filename: string; mimeType: string }): Promise<{ id: string }>;

  getOrders(ctx: AdapterContext, params?: SyncOrdersParams): Promise<ExternalOrderListResult>;
  getOrder?(ctx: AdapterContext, externalId: string): Promise<ExternalOrderDetail>;
  /** Moves an order to the provider's "preparing/confirmed" state, if supported. */
  markOrderPreparing?(ctx: AdapterContext, externalId: string): Promise<void>;
  /** Moves an order to the provider's "posted/shipped" state with tracking info, if supported. */
  markOrderShipped?(ctx: AdapterContext, externalId: string, input: { trackingCode?: string; shippingMethod?: string }): Promise<void>;
}

export interface AdapterRegistry {
  get(provider: IntegrationProviderName): IntegrationProviderAdapter;
  has(provider: IntegrationProviderName): boolean;
  list(): IntegrationProviderAdapter[];
}

export class MapAdapterRegistry implements AdapterRegistry {
  private readonly adapters = new Map<IntegrationProviderName, IntegrationProviderAdapter>();

  constructor(adapters: IntegrationProviderAdapter[]) {
    for (const adapter of adapters) this.adapters.set(adapter.provider, adapter);
  }

  get(provider: IntegrationProviderName): IntegrationProviderAdapter {
    const adapter = this.adapters.get(provider);
    if (!adapter) throw new IntegrationError(`No adapter registered for provider ${provider}`, 'UNSUPPORTED');
    return adapter;
  }

  has(provider: IntegrationProviderName): boolean {
    return this.adapters.has(provider);
  }

  list(): IntegrationProviderAdapter[] {
    return Array.from(this.adapters.values());
  }
}
