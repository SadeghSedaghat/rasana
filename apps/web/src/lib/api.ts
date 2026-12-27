'use client';

/**
 * Browser API client.
 * - Same-origin `/api/v1` (Next.js rewrite → NestJS) so auth cookies are first-party.
 * - Access token is kept in memory only (never localStorage) and refreshed transparently via the
 *   HttpOnly refresh cookie when a request returns 401.
 * - Sends `X-Requested-With: rasana-web` (required by the API's CSRF guard for cookie requests) and
 *   the active organization id (`X-Organization-Id`).
 */

export class ApiError extends Error {
  constructor(public readonly code: string, message: string, public readonly status: number, public readonly details?: unknown, public readonly requestId?: string) {
    super(message);
    this.name = 'ApiError';
  }
}

const BASE = process.env.NEXT_PUBLIC_API_BASE || '/api/v1';
const ORG_STORAGE_KEY = 'rasana.activeOrg';
const LOCALE_STORAGE_KEY = 'rasana.locale';

let accessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;
type UnauthorizedListener = () => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();

export function setAccessToken(token: string | null) { accessToken = token; }
export function getAccessToken() { return accessToken; }
export function onUnauthorized(listener: UnauthorizedListener): () => void { unauthorizedListeners.add(listener); return () => unauthorizedListeners.delete(listener); }
function emitUnauthorized() { unauthorizedListeners.forEach((l) => l()); }

let activeOrgMemory: string | null = null;
/** Synchronous in-memory mirror so queries fired in the same render pass as org selection carry the header. */
export function primeActiveOrgId(id: string | null) { activeOrgMemory = id; }
export function getActiveOrgId(): string | null {
  if (activeOrgMemory) return activeOrgMemory;
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(ORG_STORAGE_KEY);
}
export function setActiveOrgId(id: string | null) {
  if (typeof window === 'undefined') return;
  activeOrgMemory = id;
  if (id) window.localStorage.setItem(ORG_STORAGE_KEY, id); else window.localStorage.removeItem(ORG_STORAGE_KEY);
}
export function getStoredLocale(): 'fa' | 'en' {
  if (typeof window === 'undefined') return 'fa';
  return window.localStorage.getItem(LOCALE_STORAGE_KEY) === 'en' ? 'en' : 'fa';
}
export function setStoredLocale(locale: 'fa' | 'en') {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | null | undefined>;
  /** Skip attaching organization header (auth & organization-list calls). */
  noOrg?: boolean;
  /** Do not attempt a token refresh on 401. */
  noRefresh?: boolean;
  formData?: FormData;
  signal?: AbortSignal;
}

async function parse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let json: { success?: boolean; data?: T; meta?: unknown; error?: { code: string; message: string; details?: unknown; requestId?: string } } | null = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!res.ok) {
    const err = json?.error;
    throw new ApiError(err?.code ?? 'HTTP_ERROR', err?.message ?? `Request failed (${res.status})`, res.status, err?.details, err?.requestId);
  }
  return json as T;
}

export async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'rasana-web' }, body: '{}' });
      if (!res.ok) { accessToken = null; return null; }
      const json = (await res.json()) as { data?: { accessToken?: string } };
      accessToken = json.data?.accessToken ?? null;
      return accessToken;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function apiFetch<T>(path: string, opts: RequestOptions = {}): Promise<{ data: T; meta?: Record<string, unknown> }> {
  const url = new URL(`${BASE}${path.startsWith('/') ? path : `/${path}`}`, typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000');
  if (opts.query) {
    for (const [k, v] of Object.entries(opts.query)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const doFetch = async (): Promise<Response> => {
    const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'rasana-web' };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (!opts.noOrg) { const org = getActiveOrgId(); if (org) headers['X-Organization-Id'] = org; }
    let body: BodyInit | undefined;
    if (opts.formData) body = opts.formData;
    else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
    return fetch(url.toString(), { method: opts.method ?? 'GET', headers, body, credentials: 'include', signal: opts.signal });
  };

  let res = await doFetch();
  if (res.status === 401 && !opts.noRefresh) {
    const token = await refreshAccessToken();
    if (token) {
      res = await doFetch();
    } else {
      emitUnauthorized();
    }
  }
  if (res.status === 401 && !opts.noRefresh) emitUnauthorized();
  const parsed = await parse<{ data: T; meta?: Record<string, unknown> }>(res);
  return { data: parsed.data, meta: parsed.meta };
}

export const api = {
  get: <T>(path: string, query?: RequestOptions['query'], opts?: RequestOptions) => apiFetch<T>(path, { ...opts, query }),
  post: <T>(path: string, body?: unknown, opts?: RequestOptions) => apiFetch<T>(path, { ...opts, method: 'POST', body: body ?? {} }),
  patch: <T>(path: string, body?: unknown, opts?: RequestOptions) => apiFetch<T>(path, { ...opts, method: 'PATCH', body: body ?? {} }),
  delete: <T>(path: string, opts?: RequestOptions) => apiFetch<T>(path, { ...opts, method: 'DELETE' }),
  upload: <T>(path: string, formData: FormData) => apiFetch<T>(path, { method: 'POST', formData }),
};

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'VALIDATION_ERROR' && Array.isArray(err.details) && err.details.length) {
      const first = err.details[0] as { field?: string; messages?: string[] };
      return first.messages?.[0] ?? err.message;
    }
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return 'خطای غیرمنتظره رخ داد';
}
