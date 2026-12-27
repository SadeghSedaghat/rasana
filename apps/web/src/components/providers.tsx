'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Toaster } from 'sonner';
import { ApiError, api, getActiveOrgId, getStoredLocale, onUnauthorized, primeActiveOrgId, refreshAccessToken, setAccessToken, setActiveOrgId, setStoredLocale } from '@/lib/api';
import { createTranslator, type Locale, type Translator } from '@/lib/i18n';
import type { Me, Membership } from '@/lib/types';

interface AuthContextValue {
  user: Me | null;
  loading: boolean;
  memberships: Membership[];
  activeOrg: Membership | null;
  setActiveOrg: (id: string) => void;
  refreshUser: () => Promise<Me | null>;
  loginWithToken: (accessToken: string) => Promise<Me | null>;
  logout: () => Promise<void>;
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: Translator;
  dir: 'rtl' | 'ltr';
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within Providers');
  return ctx;
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: { retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 1, staleTime: 15_000, refetchOnWindowFocus: false },
    },
  }));
  const [user, setUser] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const [orgSelection, setOrgSelection] = useState<string | null>(null);
  const [locale, setLocaleState] = useState<Locale>('fa');

  const loadMe = useCallback(async (): Promise<Me | null> => {
    try {
      const res = await api.get<Me>('/auth/me', undefined, { noRefresh: true, noOrg: true });
      return res.data;
    } catch {
      return null;
    }
  }, []);

  const refreshUser = useCallback(async () => {
    let me = await loadMe();
    if (!me) {
      const token = await refreshAccessToken();
      if (token) me = await loadMe();
    }
    setUser(me);
    return me;
  }, [loadMe]);

  useEffect(() => {
    setLocaleState(getStoredLocale());
    let cancelled = false;
    (async () => {
      try {
        await refreshUser();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    const off = onUnauthorized(() => setUser(null));
    return () => { cancelled = true; off(); };
  }, [refreshUser]);

  const loginWithToken = useCallback(async (accessToken: string) => {
    setAccessToken(accessToken);
    const me = await loadMe();
    setUser(me);
    return me;
  }, [loadMe]);

  const logout = useCallback(async () => {
    try {
      await fetch(`${process.env.NEXT_PUBLIC_API_BASE || '/api/v1'}/auth/logout`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'rasana-web' }, body: '{}' });
    } catch { /* ignore */ }
    setAccessToken(null);
    setUser(null);
    queryClient.clear();
  }, [queryClient]);

  const memberships = user?.organizations ?? [];
  const activeOrg = useMemo(() => {
    const id = orgSelection ?? getActiveOrgId();
    return memberships.find((m) => m.id === id) ?? memberships[0] ?? null;
  }, [memberships, orgSelection]);

  // Keep the stored org id in sync with the effective selection (synchronously during render so
  // child queries enabled in this same pass already send X-Organization-Id).
  if (activeOrg) primeActiveOrgId(activeOrg.id);
  useEffect(() => {
    if (activeOrg && window.localStorage.getItem('rasana.activeOrg') !== activeOrg.id) setActiveOrgId(activeOrg.id);
    if (!activeOrg && window.localStorage.getItem('rasana.activeOrg')) setActiveOrgId(null);
  }, [activeOrg]);

  const setActiveOrg = useCallback((id: string) => {
    setActiveOrgId(id);
    setOrgSelection(id);
    queryClient.clear();
  }, [queryClient]);

  const setLocale = useCallback((l: Locale) => {
    setStoredLocale(l);
    setLocaleState(l);
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
      document.documentElement.dir = locale === 'fa' ? 'rtl' : 'ltr';
    }
  }, [locale]);

  const t = useMemo(() => createTranslator(locale), [locale]);
  const value: AuthContextValue = {
    user, loading, memberships, activeOrg, setActiveOrg, refreshUser, loginWithToken, logout, locale, setLocale, t, dir: locale === 'fa' ? 'rtl' : 'ltr',
  };

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={value}>
        {children}
        <Toaster theme="dark" position={locale === 'fa' ? 'bottom-left' : 'bottom-right'} richColors closeButton toastOptions={{ style: { background: '#18181B', border: '1px solid #27272A', color: '#FAFAFA' } }} />
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}
