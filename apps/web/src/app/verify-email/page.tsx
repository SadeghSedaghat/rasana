'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { AuthLayout } from '@/components/shared/auth-layout';
import { Button } from '@/components/ui/button';
import { api, errorMessage } from '@/lib/api';

function Verify() {
  const token = useSearchParams().get('token') ?? '';
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!token) { setState('error'); setMessage('توکن تأیید یافت نشد.'); return; }
    api.post('/auth/verify-email', { token }, { noRefresh: true, noOrg: true }).then(() => setState('ok')).catch((err) => { setState('error'); setMessage(errorMessage(err)); });
  }, [token]);
  return (
    <AuthLayout title="تأیید ایمیل">
      {state === 'loading' ? <p className="text-center text-sm text-muted">در حال تأیید ایمیل...</p> : null}
      {state === 'ok' ? <div className="space-y-4 text-center"><p className="text-sm text-success">ایمیل شما با موفقیت تأیید شد.</p><Button asChild className="w-full"><Link href="/dashboard">ادامه</Link></Button></div> : null}
      {state === 'error' ? <div className="space-y-4 text-center"><p role="alert" className="text-sm text-error">{message}</p><Button asChild variant="outline" className="w-full"><Link href="/login">بازگشت به ورود</Link></Button></div> : null}
    </AuthLayout>
  );
}
export default function VerifyEmailPage() { return <Suspense fallback={null}><Verify /></Suspense>; }
