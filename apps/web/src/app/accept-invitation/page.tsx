'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { AuthLayout } from '@/components/shared/auth-layout';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';

function Accept() {
  const token = useSearchParams().get('token') ?? '';
  const { user, loading, refreshUser, setActiveOrg } = useAuth();
  const router = useRouter();
  const [state, setState] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (loading) return;
    if (!user) { router.replace(`/login?next=${encodeURIComponent(`/accept-invitation?token=${token}`)}`); return; }
    if (!token || state !== 'idle') return;
    setState('loading');
    api.post<{ organizationId: string; organizationName: string }>('/invitations/accept', { token }, { noOrg: true }).then(async (res) => {
      await refreshUser();
      setActiveOrg(res.data.organizationId);
      setState('ok');
      toast.success(`به ${res.data.organizationName} پیوستید`);
    }).catch((err) => { setState('error'); setMessage(errorMessage(err)); });
  }, [loading, user, token, state, router, refreshUser, setActiveOrg]);

  return (
    <AuthLayout title="پذیرش دعوت‌نامه">
      {state === 'loading' || state === 'idle' ? <p className="text-center text-sm text-muted">در حال بررسی دعوت‌نامه...</p> : null}
      {state === 'ok' ? <div className="space-y-4 text-center"><p className="text-sm text-success">شما با موفقیت به سازمان اضافه شدید.</p><Button asChild className="w-full"><Link href="/dashboard">ورود به داشبورد</Link></Button></div> : null}
      {state === 'error' ? <div className="space-y-4 text-center"><p role="alert" className="text-sm text-error">{message}</p><Button asChild variant="outline" className="w-full"><Link href="/select-organization">بازگشت</Link></Button></div> : null}
    </AuthLayout>
  );
}
export default function AcceptInvitationPage() { return <Suspense fallback={null}><Accept /></Suspense>; }
