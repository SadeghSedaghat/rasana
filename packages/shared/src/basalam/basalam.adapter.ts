/**
 * Basalam Open API adapter.
 *
 * Every endpoint, parameter and payload below is taken from the official documentation
 * (https://developers.basalam.com/ — Quick Start, Scopes, and the API Gateway OpenAPI 3.1 spec):
 *
 *  - SSO consent:      GET  https://basalam.com/accounts/sso?client_id&scope&redirect_uri&state
 *  - Token exchange:   POST https://auth.basalam.com/oauth/token  (JSON: grant_type=authorization_code)
 *  - Whoami:           GET  https://auth.basalam.com/whoami
 *  - Current user:     GET  https://openapi.basalam.com/v1/users/me
 *  - Categories:       GET  /v1/categories
 *  - Vendor products:  GET  /v1/vendors/{vendor_id}/products
 *  - Create product:   POST /v1/vendors/{vendor_id}/products
 *  - Read product:     GET  /v1/products/{product_id}
 *  - Update product:   PATCH /v1/products/{product_id}
 *  - Upload file:      POST /v1/files (multipart: file, file_type=product.photo)
 *  - Vendor parcels:   GET  /v1/vendor-parcels?items.vendor_ids=...&cursor=...&per_page=... (max 30)
 *  - Parcel detail:    GET  /v1/vendor-parcels/{parcel_id}
 *  - Confirm (prep):   POST /v1/vendor-parcels/{parcel_id}/set-preparation
 *  - Posted (ship):    POST /v1/vendor-parcels/{parcel_id}/set-posted  { tracking_code?, shipping_method }
 *
 * Capabilities the official API does NOT document (and therefore are not implemented):
 *  - PKCE parameters on the authorization request
 *  - Token revocation endpoint
 *  - Vendor order creation / cancellation / arbitrary status update
 *  - Vendor product deletion (we fall back to unpublishing via PATCH status=3790)
 */
import {
  AdapterContext,
  AuthorizeUrlParams,
  ExchangeCodeParams,
  ExternalAccount,
  ExternalCategory,
  ExternalOrder,
  ExternalOrderDetail,
  ExternalOrderItem,
  ExternalOrderListResult,
  ExternalProduct,
  ExternalProductInput,
  ExternalProductListResult,
  ExternalProductVariant,
  IntegrationCapabilities,
  IntegrationError,
  IntegrationProviderAdapter,
  OAuthTokens,
  RefreshParams,
  SyncOrdersParams,
  SyncProductsParams,
} from '../integrations';
import { BASALAM_SCOPES, BASALAM_SHIPPING_METHODS, BASALAM_UNSUPPORTED_FEATURES, BasalamShippingMethodName } from '../constants';

export interface BasalamAdapterConfig {
  /** API gateway base URL — https://openapi.basalam.com */
  apiBaseUrl: string;
  /** Auth base URL — https://auth.basalam.com */
  authBaseUrl: string;
  /** SSO consent base URL — https://basalam.com */
  ssoBaseUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Product status values documented in CreateProductSchema. */
export const BASALAM_PRODUCT_STATUS = {
  PUBLISHED: 2976,
  UNPUBLISHED: 3790,
} as const;

/** Parcel status ids documented on GET /v1/vendor-parcels. */
export const BASALAM_PARCEL_STATUS = {
  NEW_ORDER: 3739,
  PREPARATION_IN_PROGRESS: 3237,
  POSTED: 3238,
  WRONG_TRACKING_CODE: 5017,
  PRODUCT_IS_NOT_DELIVERED: 3572,
  PROBLEM_IS_REPORTED: 3740,
  CUSTOMER_CANCEL_REQUEST: 4633,
  OVERDUE_AGREEMENT_REQUEST: 5075,
  SATISFIED: 3195,
  DEFINITIVE_DISSATISFACTION: 3233,
  CANCEL: 3067,
  VENDOR_CANCEL_REQUEST: 6440,
} as const;

// ---------------------------------------------------------------------------
// Raw response shapes (subset of the official OpenAPI schemas that we consume)
// ---------------------------------------------------------------------------

interface RawEnum {
  name?: string;
  value?: string | number | boolean;
  description?: string | null;
}
interface RawPhoto {
  id: number;
  original: string;
  xs?: string;
  sm?: string;
  md?: string;
  lg?: string;
}
interface RawVariant {
  id?: number | null;
  price?: number | null;
  primary_price?: number | null;
  stock: number;
  sku?: string | null;
  properties?: { property?: { id?: number; title?: string }; value?: { id?: number; title?: string; value?: string | null } }[];
}
interface RawVendorProduct {
  id: number;
  category_id?: number | null;
  title: string;
  price: number;
  primary_price?: number | null;
  photo?: RawPhoto | null;
  status?: RawEnum | null;
  inventory: number;
  preparation_day?: number | null;
  published?: boolean | null;
  net_weight?: number | null;
  packaged_weight?: number | null;
  variant?: RawVariant[] | null;
  sku?: string | null;
  is_wholesale?: boolean | null;
}
interface RawProductDetail extends Omit<RawVendorProduct, 'photo'> {
  photo?: RawPhoto | null;
  photos?: RawPhoto[] | null;
  summary?: string | null;
  description?: string | null;
  category?: { id: number; title?: string } | null;
}
interface RawCategory {
  id: number;
  title: string;
  children?: RawCategory[] | null;
}
interface RawParcelItem {
  id: number;
  title: string;
  quantity: number;
  price: number;
  product?: { id: number; name?: string | null; category_id?: number; photos?: unknown[] };
  variation?: { id: number; properties?: { property?: { title?: string }; value?: { title?: string; value?: string | null } }[] | null } | null;
}
interface RawParcel {
  id: number;
  total_items_price: number;
  created_at?: string;
  updated_at?: string;
  confirmed_at?: string;
  send_at?: string | null;
  delivery_at?: string;
  shipping_cost?: number;
  estimate_send_at?: string | null;
  status?: { id: number; title: string } | null;
  shipping_method?: { current?: { id: number; title: string }; default?: { id: number; title: string } } | null;
  order?: {
    id: number;
    paid_at?: string | null;
    created_at?: string;
    customer?: {
      recipient?: { name?: string; mobile?: string | null; postal_code?: string | null; postal_address?: string | null; house_number?: string | null; house_unit?: string | null };
      city?: { id: number; title: string } | null;
      user?: { id: number; hash_id?: string; name?: string };
    };
  };
  items?: RawParcelItem[];
  post_receipt?: { tracking_code?: string | null } | null;
  vendor?: { id: number };
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function mapVariant(v: RawVariant, index: number): ExternalProductVariant {
  return {
    externalId: v.id != null ? String(v.id) : undefined,
    sku: v.sku ?? null,
    price: v.price ?? null,
    primaryPrice: v.primary_price ?? null,
    stock: v.stock ?? 0,
    properties: (v.properties ?? []).map((p) => ({
      property: p.property?.title ?? '',
      value: p.value?.title ?? p.value?.value ?? '',
    })),
  };
}

/** Maps a VendorProductResponse (list endpoint) or ReadProductResponse (detail endpoint). */
export function mapBasalamProduct(raw: RawVendorProduct | RawProductDetail): ExternalProduct {
  const detail = raw as RawProductDetail;
  const photo = raw.photo ?? null;
  const photos = detail.photos ?? (photo ? [photo] : []);
  const statusName = raw.status?.name ?? undefined;
  return {
    externalId: String(raw.id),
    title: raw.title,
    sku: raw.sku ?? undefined,
    price: raw.price,
    primaryPrice: raw.primary_price ?? null,
    stock: raw.inventory ?? 0,
    categoryExternalId: raw.category_id != null ? String(raw.category_id) : detail.category?.id != null ? String(detail.category.id) : undefined,
    statusName,
    statusValue: raw.status?.value as string | number | undefined,
    published: raw.published ?? undefined,
    photoUrl: photo?.original ?? null,
    photoUrls: photos.map((p) => p.original).filter(Boolean),
    brief: detail.summary ?? null,
    description: detail.description ?? null,
    weight: raw.net_weight ?? null,
    packageWeight: raw.packaged_weight ?? null,
    preparationDays: raw.preparation_day ?? null,
    variants: (raw.variant ?? []).map(mapVariant),
    raw,
  };
}

function mapParcelItem(item: RawParcelItem): ExternalOrderItem {
  const unitPrice = item.price;
  return {
    externalId: String(item.id),
    title: item.title,
    quantity: item.quantity,
    unitPrice,
    total: unitPrice * item.quantity,
    productExternalId: item.product?.id != null ? String(item.product.id) : undefined,
    productTitle: item.product?.name ?? item.title,
    variantExternalId: item.variation?.id != null ? String(item.variation.id) : undefined,
    variantProperties: (item.variation?.properties ?? []).map((p) => ({
      property: p.property?.title ?? '',
      value: p.value?.title ?? p.value?.value ?? '',
    })),
    raw: item,
  };
}

/** Maps a ParcelSummaryResponse or ParcelResponse to the provider-neutral order shape. */
export function mapBasalamParcel(parcel: RawParcel): ExternalOrder {
  const order = parcel.order;
  const customer = order?.customer;
  const recipient = customer?.recipient;
  const cityTitle = customer?.city?.title;
  const addressParts = [recipient?.postal_address, recipient?.house_number ? `پلاک ${recipient.house_number}` : null, recipient?.house_unit ? `واحد ${recipient.house_unit}` : null].filter(Boolean);
  const items = (parcel.items ?? []).map(mapParcelItem);
  const itemsTotal = items.reduce((s, it) => s + it.total, 0);
  const shippingCost = typeof parcel.shipping_cost === 'number' ? parcel.shipping_cost : null;
  const totalItemsPrice = parcel.total_items_price ?? itemsTotal;
  const statusCode = parcel.status?.id ?? '';
  const statusTitle = parcel.status?.title ?? '';
  return {
    externalId: String(parcel.id),
    orderNumber: `BSL-${parcel.id}`,
    statusCode,
    statusTitle,
    totalItemsPrice,
    shippingCost,
    total: totalItemsPrice + (shippingCost ?? 0),
    createdAt: parseDate(order?.created_at) ?? parseDate(parcel.created_at) ?? new Date(0),
    paidAt: parseDate(order?.paid_at),
    updatedAt: parseDate(parcel.updated_at),
    customer: {
      externalId: customer?.user?.id != null ? String(customer.user.id) : undefined,
      name: recipient?.name || customer?.user?.name || 'Basalam customer',
      phone: recipient?.mobile ?? undefined,
      city: cityTitle ?? undefined,
      province: undefined,
      address: addressParts.length ? addressParts.join('، ') : undefined,
      postalCode: recipient?.postal_code ?? undefined,
    },
    items,
    shippingMethod: parcel.shipping_method?.current?.title ?? parcel.shipping_method?.default?.title ?? undefined,
    trackingCode: parcel.post_receipt?.tracking_code ?? null,
    estimateSendAt: parseDate(parcel.estimate_send_at),
    raw: parcel,
  };
}

function flattenCategories(nodes: RawCategory[], parentExternalId?: string, out: ExternalCategory[] = []): ExternalCategory[] {
  for (const node of nodes) {
    out.push({ externalId: String(node.id), title: node.title, parentExternalId });
    if (node.children?.length) flattenCategories(node.children, String(node.id), out);
  }
  return out;
}

export class BasalamAdapter implements IntegrationProviderAdapter {
  readonly provider = 'BASALAM' as const;
  readonly displayName = 'Basalam';
  readonly capabilities: IntegrationCapabilities;

  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly config: BasalamAdapterConfig) {
    this.fetchImpl = config.fetchImpl ?? ((...args) => fetch(...args));
    this.timeoutMs = config.timeoutMs ?? 20_000;
    this.capabilities = {
      oauthAuthorizationCode: true,
      oauthPkce: false,
      tokenRefresh: true,
      tokenRevocation: false,
      personalAccessToken: true,
      webhooks: true,
      productCreate: true,
      productUpdate: true,
      productDelete: false,
      orderCreate: false,
      orderStatusUpdate: true,
      orderCancel: false,
      notes: [
        { feature: 'Authorization Code + state', supported: true, detail: 'Implemented per the Basalam Quick Start (state validated server-side).' },
        { feature: 'Token refresh', supported: true, detail: 'Attempts the documented token endpoint with grant_type=refresh_token. Basalam does not document this grant; if it is rejected the credential is marked expired and the store must reconnect.' },
        ...BASALAM_UNSUPPORTED_FEATURES.map((u) => ({ feature: u.feature, supported: false, detail: u.detail })),
      ],
    };
  }

  // -------------------------------------------------------------------------
  // OAuth / credentials
  // -------------------------------------------------------------------------

  getAuthorizationUrl(params: AuthorizeUrlParams): string {
    // PKCE is NOT documented by Basalam — we deliberately do not send code_challenge parameters.
    const url = new URL('/accounts/sso', this.config.ssoBaseUrl);
    url.searchParams.set('client_id', params.clientId);
    url.searchParams.set('scope', params.scopes.join(' '));
    url.searchParams.set('redirect_uri', params.redirectUri);
    url.searchParams.set('state', params.state);
    return url.toString();
  }

  async exchangeCodeForTokens(params: ExchangeCodeParams): Promise<OAuthTokens> {
    const body = {
      grant_type: 'authorization_code',
      client_id: params.clientId,
      client_secret: params.clientSecret,
      redirect_uri: params.redirectUri,
      code: params.code,
    };
    const raw = await this.tokenRequest(body);
    return this.toTokens(raw);
  }

  async refreshCredentials(params: RefreshParams): Promise<OAuthTokens> {
    const body = {
      grant_type: 'refresh_token',
      client_id: params.clientId,
      client_secret: params.clientSecret,
      refresh_token: params.refreshToken,
    };
    const raw = await this.tokenRequest(body);
    const tokens = this.toTokens(raw);
    // Some servers omit refresh_token on refresh; keep the previous one in that case.
    if (!tokens.refreshToken) tokens.refreshToken = params.refreshToken;
    return tokens;
  }

  async revokeCredentials(_ctx: AdapterContext): Promise<void> {
    void _ctx;
    throw new IntegrationError('Basalam does not document a token revocation endpoint', 'UNSUPPORTED');
  }

  private async tokenRequest(body: Record<string, string>): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.config.authBaseUrl.replace(/\/$/, '')}/oauth/token`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new IntegrationError(`Could not reach Basalam auth server: ${(err as Error).name}`, 'NETWORK');
    }
    const text = await response.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      /* non-JSON error body */
    }
    if (!response.ok) {
      const error = typeof json.error === 'string' ? json.error : undefined;
      if (error === 'invalid_grant') throw new IntegrationError('Authorization code or refresh token is invalid or expired', 'INVALID_GRANT', response.status);
      if (error === 'invalid_client') throw new IntegrationError('Basalam rejected the client credentials', 'INVALID_CREDENTIALS', response.status);
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        throw new IntegrationError(`Basalam token request rejected (${error ?? response.status})`, 'INVALID_GRANT', response.status);
      }
      if (response.status === 429) throw new IntegrationError('Basalam rate limit exceeded', 'RATE_LIMITED', 429, retryAfterFrom(response));
      throw new IntegrationError(`Basalam token endpoint failed with status ${response.status}`, response.status >= 500 ? 'SERVER_ERROR' : 'INVALID_GRANT', response.status);
    }
    if (typeof json.access_token !== 'string') {
      throw new IntegrationError('Basalam token response did not include an access_token', 'SERVER_ERROR', response.status);
    }
    return json;
  }

  private toTokens(raw: Record<string, unknown>): OAuthTokens {
    const expiresIn = typeof raw.expires_in === 'number' ? raw.expires_in : Number(raw.expires_in);
    return {
      accessToken: String(raw.access_token),
      refreshToken: typeof raw.refresh_token === 'string' ? raw.refresh_token : undefined,
      tokenType: typeof raw.token_type === 'string' ? raw.token_type : 'Bearer',
      expiresAt: Number.isFinite(expiresIn) && expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
      scopes: typeof raw.scope === 'string' ? raw.scope.split(/\s+/).filter(Boolean) : undefined,
    };
  }

  // -------------------------------------------------------------------------
  // Transport
  // -------------------------------------------------------------------------

  private async request<T>(ctx: AdapterContext, method: string, path: string, opts: { query?: Record<string, string | number | boolean | undefined | null>; body?: unknown; formData?: FormData } = {}): Promise<T> {
    const url = new URL(path, this.config.apiBaseUrl.replace(/\/?$/, '/'));
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
      }
    }
    let accessToken = ctx.accessToken;
    let refreshed = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${accessToken}` };
      let body: RequestInit["body"] | undefined;
      if (opts.formData) {
        body = opts.formData;
      } else if (opts.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(opts.body);
      }
      let response: Response;
      try {
        response = await this.fetchImpl(url.toString(), { method, headers, body, signal: AbortSignal.timeout(this.timeoutMs) });
      } catch (err) {
        const e = err as Error;
        throw new IntegrationError(`Basalam request failed: ${e.name === 'TimeoutError' ? 'request timed out' : 'network error'}`, 'NETWORK');
      }
      if (response.status === 401 && !refreshed && ctx.refresh) {
        // Access token rejected: try one refresh, then replay the request.
        refreshed = true;
        const tokens = await ctx.refresh();
        accessToken = tokens.accessToken;
        if (ctx.onTokensRefreshed) await ctx.onTokensRefreshed(tokens);
        continue;
      }
      const text = await response.text();
      let json: unknown = undefined;
      if (text) {
        try {
          json = JSON.parse(text);
        } catch {
          json = undefined;
        }
      }
      if (response.ok) return json as T;
      throw this.mapHttpError(response, json);
    }
    throw new IntegrationError('Basalam request was unauthorized after token refresh', 'UNAUTHORIZED', 401);
  }

  private mapHttpError(response: Response, json: unknown): IntegrationError {
    const status = response.status;
    const detail = typeof json === 'object' && json !== null ? json : undefined;
    const messageFromBody = detail && typeof (detail as { detail?: unknown }).detail === 'string' ? (detail as { detail: string }).detail : undefined;
    if (status === 401) return new IntegrationError('Basalam access token is invalid or expired', 'UNAUTHORIZED', status);
    if (status === 403) return new IntegrationError('Basalam token lacks the required scope for this operation', 'FORBIDDEN', status);
    if (status === 404) return new IntegrationError('Basalam resource not found', 'NOT_FOUND', status);
    if (status === 429) return new IntegrationError('Basalam rate limit exceeded', 'RATE_LIMITED', status, retryAfterFrom(response));
    if (status === 422 || status === 400) return new IntegrationError(messageFromBody ?? 'Basalam rejected the request payload', 'VALIDATION', status, undefined, detail);
    if (status >= 500) return new IntegrationError(`Basalam server error (${status})`, 'SERVER_ERROR', status);
    return new IntegrationError(`Basalam request failed (${status})`, 'VALIDATION', status, undefined, detail);
  }

  // -------------------------------------------------------------------------
  // Account / store / categories
  // -------------------------------------------------------------------------

  async authenticate(ctx: AdapterContext): Promise<ExternalAccount> {
    const me = await this.request<{ id: number; hash_id?: string; username?: string | null; name: string; vendor?: { id: number; identifier?: string; title?: string } | null }>(ctx, 'GET', 'v1/users/me');
    return {
      externalAccountId: String(me.id),
      displayName: me.name,
      username: me.username ?? undefined,
      externalShopId: me.vendor?.id != null ? String(me.vendor.id) : undefined,
      shopName: me.vendor?.title ?? undefined,
    };
  }

  async getStore(ctx: AdapterContext): Promise<ExternalAccount> {
    return this.authenticate(ctx);
  }

  async getCategories(ctx: AdapterContext): Promise<ExternalCategory[]> {
    const res = await this.request<{ data?: RawCategory[] }>(ctx, 'GET', 'v1/categories');
    return flattenCategories(res.data ?? []);
  }

  // -------------------------------------------------------------------------
  // Products
  // -------------------------------------------------------------------------

  private requireShopId(ctx: AdapterContext): string {
    if (!ctx.shopId) throw new IntegrationError('The connected Basalam account has no vendor (store)', 'VALIDATION');
    return ctx.shopId;
  }

  async getProducts(ctx: AdapterContext, params: SyncProductsParams = {}): Promise<ExternalProductListResult> {
    const vendorId = this.requireShopId(ctx);
    const page = params.page && params.page > 0 ? params.page : 1;
    const perPage = params.perPage && params.perPage > 0 ? params.perPage : 50;
    const res = await this.request<{ data?: RawVendorProduct[] | null; total_count?: number | null; result_count?: number; total_page?: number | null; page?: number | null; per_page?: number | null }>(ctx, 'GET', `v1/vendors/${encodeURIComponent(vendorId)}/products`, {
      query: { page, per_page: perPage, sort: 'id:desc' },
    });
    const items = (res.data ?? []).map(mapBasalamProduct);
    return {
      items,
      page: res.page ?? page,
      perPage: res.per_page ?? perPage,
      totalCount: res.total_count ?? null,
      totalPages: res.total_page ?? null,
    };
  }

  async getProduct(ctx: AdapterContext, externalId: string): Promise<ExternalProduct> {
    const raw = await this.request<RawProductDetail>(ctx, 'GET', `v1/products/${encodeURIComponent(externalId)}`);
    return mapBasalamProduct(raw);
  }

  private buildProductPayload(input: Partial<ExternalProductInput>, create: boolean): Record<string, unknown> {
    const body: Record<string, unknown> = {};
    if (input.title !== undefined) body.name = input.title;
    if (input.price !== undefined) body.primary_price = Math.round(input.price);
    if (input.stock !== undefined) body.stock = Math.round(input.stock);
    if (input.sku !== undefined) body.sku = input.sku;
    if (input.brief !== undefined) body.brief = input.brief;
    if (input.description !== undefined) body.description = input.description;
    if (input.weight !== undefined) body.weight = input.weight;
    if (input.packageWeight !== undefined) body.package_weight = Math.round(input.packageWeight);
    if (input.preparationDays !== undefined) body.preparation_days = Math.round(input.preparationDays);
    if (input.published !== undefined) body.status = input.published ? BASALAM_PRODUCT_STATUS.PUBLISHED : BASALAM_PRODUCT_STATUS.UNPUBLISHED;
    if (input.categoryExternalId !== undefined) {
      const cat = Number(input.categoryExternalId);
      if (!Number.isInteger(cat) || cat <= 0) throw new IntegrationError('categoryExternalId must be a Basalam category id', 'VALIDATION');
      body.category_id = cat;
    }
    if (input.photoIds && input.photoIds.length > 0) {
      body.photo = input.photoIds[0];
      body.photos = input.photoIds;
    }
    if (input.variants !== undefined) {
      body.variants = input.variants.map((v) => ({
        primary_price: Math.round(v.primaryPrice),
        stock: Math.round(v.stock),
        ...(v.sku ? { sku: v.sku } : {}),
        properties: v.properties,
      }));
    }
    if (create) {
      // CreateProductSchema required fields (OpenAPI: name, category_id, status, preparation_days, package_weight, is_wholesale)
      if (body.category_id === undefined) throw new IntegrationError('Basalam requires a category to create a product', 'VALIDATION');
      if (body.preparation_days === undefined) body.preparation_days = 3;
      if (body.package_weight === undefined) body.package_weight = Math.max(1, Math.round((input.weight ?? 400) + 100)); // package weight = net weight + packaging allowance
      if (body.status === undefined) body.status = BASALAM_PRODUCT_STATUS.UNPUBLISHED;
      body.is_wholesale = false;
    }
    return body;
  }

  async createProduct(ctx: AdapterContext, input: ExternalProductInput): Promise<ExternalProduct> {
    const vendorId = this.requireShopId(ctx);
    const raw = await this.request<RawVendorProduct>(ctx, 'POST', `v1/vendors/${encodeURIComponent(vendorId)}/products`, { body: this.buildProductPayload(input, true) });
    return mapBasalamProduct(raw);
  }

  async updateProduct(ctx: AdapterContext, externalId: string, input: Partial<ExternalProductInput>): Promise<ExternalProduct> {
    const raw = await this.request<RawVendorProduct>(ctx, 'PATCH', `v1/products/${encodeURIComponent(externalId)}`, { body: this.buildProductPayload(input, false) });
    return mapBasalamProduct(raw);
  }

  async deleteProduct(_ctx: AdapterContext, _externalId: string): Promise<void> {
    void _ctx;
    void _externalId;
    throw new IntegrationError('Basalam does not document a vendor product-delete endpoint', 'UNSUPPORTED');
  }

  async uploadProductImage(ctx: AdapterContext, file: { buffer: Buffer; filename: string; mimeType: string }): Promise<{ id: string }> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }), file.filename);
    form.append('file_type', 'product.photo');
    const res = await this.request<{ id: number | string }>(ctx, 'POST', 'v1/files', { formData: form });
    return { id: String(res.id) };
  }

  // -------------------------------------------------------------------------
  // Orders (vendor parcels)
  // -------------------------------------------------------------------------

  async getOrders(ctx: AdapterContext, params: SyncOrdersParams = {}): Promise<ExternalOrderListResult> {
    const vendorId = this.requireShopId(ctx);
    const perPage = Math.min(params.perPage && params.perPage > 0 ? params.perPage : 30, 30); // OpenAPI: per_page maximum 30
    const res = await this.request<{ data?: RawParcel[]; next_cursor?: string | null }>(ctx, 'GET', 'v1/vendor-parcels', {
      query: {
        'items.vendor_ids': vendorId,
        per_page: perPage,
        cursor: params.cursor ?? undefined,
        'created_at[gte]': params.createdSince ? params.createdSince.toISOString() : undefined,
        statuses: params.statuses?.length ? params.statuses.join(',') : undefined,
      },
    });
    return {
      items: (res.data ?? []).map(mapBasalamParcel),
      nextCursor: res.next_cursor ?? null,
    };
  }

  async getOrder(ctx: AdapterContext, externalId: string): Promise<ExternalOrderDetail> {
    const raw = await this.request<RawParcel>(ctx, 'GET', `v1/vendor-parcels/${encodeURIComponent(externalId)}`);
    return mapBasalamParcel(raw);
  }

  async markOrderPreparing(ctx: AdapterContext, externalId: string): Promise<void> {
    const res = await this.request<{ result?: unknown }>(ctx, 'POST', `v1/vendor-parcels/${encodeURIComponent(externalId)}/set-preparation`);
    if (res?.result === false) throw new IntegrationError('Basalam rejected the order confirmation', 'VALIDATION');
  }

  async markOrderShipped(ctx: AdapterContext, externalId: string, input: { trackingCode?: string; shippingMethod?: string }): Promise<void> {
    const method = input.shippingMethod as BasalamShippingMethodName | undefined;
    const code = method ? BASALAM_SHIPPING_METHODS[method] : undefined;
    if (!code) {
      throw new IntegrationError('shippingMethod must be one of the Basalam shipping method names', 'VALIDATION');
    }
    const body: Record<string, unknown> = { shipping_method: code };
    if (input.trackingCode) body.tracking_code = input.trackingCode;
    const res = await this.request<{ result?: unknown }>(ctx, 'POST', `v1/vendor-parcels/${encodeURIComponent(externalId)}/set-posted`, { body });
    if (res?.result === false) throw new IntegrationError('Basalam rejected the shipment registration', 'VALIDATION');
  }
}

function retryAfterFrom(response: Response): number | undefined {
  const retryAfter = response.headers.get('retry-after');
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds;
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000));
  }
  const reset = response.headers.get('x-ratelimit-reset');
  if (reset) {
    const n = Number(reset);
    if (Number.isFinite(n) && n > 0) {
      // Heuristic: values below 1e9 are seconds-from-now, larger are epoch seconds.
      return n > 1_000_000_000 ? Math.max(0, n - Math.floor(Date.now() / 1000)) : Math.ceil(n);
    }
  }
  return undefined;
}

export const BASALAM_DEFAULT_SCOPES: string[] = [...BASALAM_SCOPES];
