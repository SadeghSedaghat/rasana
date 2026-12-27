'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { useAuth } from '@/components/providers';
import { AuthLayout, FormField } from '@/components/shared/auth-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';

const schema = z.object({ email: z.string().email('ایمیل معتبر وارد کنید'), password: z.string().min(1, 'رمز عبور را وارد کنید') });
type FormValues = z.infer<typeof schema>;

function LoginForm() {
  const { loginWithToken, t, user, loading } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next');
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });

  useEffect(() => {
    if (!loading && user) router.replace(next && next.startsWith('/') ? next : '/dashboard');
  }, [loading, user, router, next]);

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    try {
      const res = await api.post<{ accessToken: string; user: { name: string } }>('/auth/login', values, { noRefresh: true, noOrg: true });
      await loginWithToken(res.data.accessToken);
      toast.success(`${t('welcomeBack')} ${res.data.user.name}`);
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard');
    } catch (err) {
      setServerError(errorMessage(err));
    }
  };

  return (
    <AuthLayout title={t('login')} subtitle={t('signInSubtitle')} footer={<>{t('noAccount')} <Link href="/register" className="font-medium text-primary hover:underline">{t('createAccount')}</Link></>}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {serverError ? <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-sm text-red-300">{serverError}</div> : null}
        <FormField label={t('email')} htmlFor="email" error={errors.email?.message}>
          <Input id="email" type="email" autoComplete="email" dir="ltr" placeholder="you@example.com" aria-invalid={!!errors.email} {...register('email')} />
        </FormField>
        <FormField label={t('password')} htmlFor="password" error={errors.password?.message}>
          <Input id="password" type="password" autoComplete="current-password" dir="ltr" aria-invalid={!!errors.password} {...register('password')} />
        </FormField>
        <div className="flex justify-end"><Link href="/forgot-password" className="text-xs text-muted hover:text-primary">{t('forgotPassword')}</Link></div>
        <Button type="submit" className="w-full" loading={isSubmitting}>{t('login')}</Button>
      </form>
    </AuthLayout>
  );
}

export default function LoginPage() {
  return <Suspense fallback={null}><LoginForm /></Suspense>;
}
