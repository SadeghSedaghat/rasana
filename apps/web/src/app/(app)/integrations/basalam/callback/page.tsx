'use client';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { api, errorMessage } from '@/lib/api';

/**
 * Landing page for the Basalam OAuth redirect. Basalam appends ?code=&state= to the API callback,
 * which forwards here. This page completes the exchange against the API (authenticated, same-origin)
 * where the single-use state is validated server-side before the code is exchanged.
 */
function CallbackInner() {
  const params = useSearchParams();
  const router = useRouter();
  const qc = useQueryClient();
  const { user, loading, activeOrg, refreshUser } = useAuth();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (loading) return;
    if (!user) { router.replace(`/login?next=${encodeURIComponent(`/integrations/basalam/callback?${params.toString()}`)}`); return; }
    if (started.current) return;
    started.current = true;
    const code = params.get('code') ?? '';
    const state = params.get('state') ?? '';
    const oauthError = params.get('error');
    if (oauthError) { setError(`دسترسی توسط باسلام رد شد (${oauthError})`); return; }
    if (!code || !state) { setError('پارامترهای بازگشت از باسلام ناقص است.'); return; }
    (async () => {
      try {
        await refreshUser();
        // Send the active organization header (RBAC: integrations:manage). The server additionally verifies
        // that the single-use state was created by this user for this organization's integration.
        const res = await api.post<{ integrationId: string; shopName?: string; displayName: string }>('/integrations/basalam/oauth/complete', { code, state });
        qc.invalidateQueries({ queryKey: ['integrations'] });
        toast.success(`غرفه «${res.data.shopName ?? res.data.displayName}» متصل شد`);
        router.replace('/integrations/basalam');
      } catch (err) {
        setError(errorMessage(err));
      }
    })();
  }, [loading, user, params, router, qc, refreshUser]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center">
      <Card className="w-full max-w-md p-8 text-center">
        {error ? (
          <><XCircle className="mx-auto mb-3 h-10 w-10 text-error" /><h1 className="text-lg font-semibold">اتصال ناموفق بود</h1><p role="alert" className="mt-2 text-sm text-muted">{error}</p><Button asChild className="mt-5"><Link href="/integrations/basalam">بازگشت به صفحه اتصال</Link></Button></>
        ) : (
          <><Loader2 className="mx-auto mb-3 h-10 w-10 animate-spin text-primary" /><h1 className="text-lg font-semibold">در حال تکمیل اتصال به باسلام...</h1><p className="mt-2 text-sm text-muted">اعتبارسنجی state و تبادل کد مجوز در سرور انجام می‌شود.</p></>
        )}
      </Card>
      {activeOrg ? null : null}
    </div>
  );
}

export default function BasalamCallbackPage() { return <Suspense fallback={null}><CallbackInner /></Suspense>; }
