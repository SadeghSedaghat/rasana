'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useAuth } from '@/components/providers';
import { AuthLayout, FormField } from '@/components/shared/auth-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';

const schema = z.object({ email: z.string().email('ایمیل معتبر وارد کنید') });
type FormValues = z.infer<typeof schema>;

export default function ForgotPasswordPage() {
  const { t } = useAuth();
  const [sent, setSent] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { email: '' } });
  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    try {
      await api.post('/auth/forgot-password', values, { noRefresh: true, noOrg: true });
      setSent(true);
    } catch (err) {
      setServerError(errorMessage(err));
    }
  };
  return (
    <AuthLayout title={t('resetPassword')} subtitle="ایمیل خود را وارد کنید تا لینک بازیابی برایتان ارسال شود" footer={<Link href="/login" className="font-medium text-primary hover:underline">{t('backToLogin')}</Link>}>
      {sent ? (
        <div className="space-y-4 text-center"><p className="text-sm text-muted">{t('resetLinkSent')}</p><Button asChild variant="outline" className="w-full"><Link href="/login">{t('backToLogin')}</Link></Button></div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {serverError ? <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-sm text-red-300">{serverError}</div> : null}
          <FormField label={t('email')} htmlFor="email" error={errors.email?.message}><Input id="email" type="email" dir="ltr" autoComplete="email" aria-invalid={!!errors.email} {...register('email')} /></FormField>
          <Button type="submit" className="w-full" loading={isSubmitting}>{t('sendResetLink')}</Button>
        </form>
      )}
    </AuthLayout>
  );
}
