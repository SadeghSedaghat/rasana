'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { useAuth } from '@/components/providers';
import { AuthLayout, FormField } from '@/components/shared/auth-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';

const schema = z.object({
  password: z.string().min(10, 'رمز عبور حداقل ۱۰ کاراکتر').max(128).regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, 'رمز عبور باید شامل حرف بزرگ، حرف کوچک و عدد باشد'),
  confirmPassword: z.string(),
}).refine((v) => v.password === v.confirmPassword, { path: ['confirmPassword'], message: 'تکرار رمز عبور مطابقت ندارد' });
type FormValues = z.infer<typeof schema>;

function ResetForm() {
  const { t } = useAuth();
  const router = useRouter();
  const token = useSearchParams().get('token') ?? '';
  const [serverError, setServerError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { password: '', confirmPassword: '' } });
  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    try {
      await api.post('/auth/reset-password', { token, password: values.password }, { noRefresh: true, noOrg: true });
      toast.success(t('passwordChanged'));
      router.replace('/login');
    } catch (err) { setServerError(errorMessage(err)); }
  };
  if (!token) return <AuthLayout title={t('resetPassword')}><p className="text-center text-sm text-muted">لینک بازیابی نامعتبر است.</p><Button asChild variant="outline" className="mt-4 w-full"><Link href="/forgot-password">درخواست لینک جدید</Link></Button></AuthLayout>;
  return (
    <AuthLayout title={t('resetPassword')} subtitle="رمز عبور جدید خود را وارد کنید" footer={<Link href="/login" className="font-medium text-primary hover:underline">{t('backToLogin')}</Link>}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {serverError ? <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-sm text-red-300">{serverError}</div> : null}
        <FormField label={t('newPassword')} htmlFor="password" error={errors.password?.message} hint="حداقل ۱۰ کاراکتر شامل حرف بزرگ، حرف کوچک و عدد"><Input id="password" type="password" autoComplete="new-password" dir="ltr" aria-invalid={!!errors.password} {...register('password')} /></FormField>
        <FormField label={t('confirmPassword')} htmlFor="confirmPassword" error={errors.confirmPassword?.message}><Input id="confirmPassword" type="password" autoComplete="new-password" dir="ltr" aria-invalid={!!errors.confirmPassword} {...register('confirmPassword')} /></FormField>
        <Button type="submit" className="w-full" loading={isSubmitting}>{t('save')}</Button>
      </form>
    </AuthLayout>
  );
}
export default function ResetPasswordPage() { return <Suspense fallback={null}><ResetForm /></Suspense>; }
