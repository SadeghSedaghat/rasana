'use client';
import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { useAuth } from '@/components/providers';
import { AuthLayout, FormField } from '@/components/shared/auth-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';

const schema = z.object({
  name: z.string().trim().min(2, 'نام باید حداقل ۲ حرف باشد').max(100),
  email: z.string().email('ایمیل معتبر وارد کنید'),
  password: z.string().min(10, 'رمز عبور حداقل ۱۰ کاراکتر').max(128).regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, 'رمز عبور باید شامل حرف بزرگ، حرف کوچک و عدد باشد'),
  confirmPassword: z.string(),
  organizationName: z.string().trim().max(120).optional(),
}).refine((v) => v.password === v.confirmPassword, { path: ['confirmPassword'], message: 'تکرار رمز عبور مطابقت ندارد' });
type FormValues = z.infer<typeof schema>;

export default function RegisterPage() {
  const { t } = useAuth();
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: { name: '', email: '', password: '', confirmPassword: '', organizationName: '' } });

  const onSubmit = async (values: FormValues) => {
    setServerError(null);
    try {
      await api.post('/auth/register', { name: values.name, email: values.email, password: values.password, ...(values.organizationName ? { organizationName: values.organizationName } : {}) }, { noRefresh: true, noOrg: true });
      setDone(true);
      toast.success(t('created'));
    } catch (err) {
      setServerError(errorMessage(err));
    }
  };

  if (done) {
    return (
      <AuthLayout title="ثبت‌نام موفق" subtitle="حساب کاربری شما ساخته شد">
        <div className="space-y-4 text-center">
          <p className="text-sm text-muted">ایمیل تأیید برای شما ارسال شد. می‌توانید همین حالا وارد شوید و ایمیل خود را تأیید کنید.</p>
          <Button asChild className="w-full"><Link href="/login">{t('login')}</Link></Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t('register')} subtitle={t('registerSubtitle')} footer={<>{t('haveAccount')} <Link href="/login" className="font-medium text-primary hover:underline">{t('login')}</Link></>}>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {serverError ? <div role="alert" className="rounded-md border border-error/30 bg-error/10 px-3 py-2 text-sm text-red-300">{serverError}</div> : null}
        <FormField label={t('name')} htmlFor="name" error={errors.name?.message}><Input id="name" autoComplete="name" aria-invalid={!!errors.name} {...register('name')} /></FormField>
        <FormField label={t('email')} htmlFor="email" error={errors.email?.message}><Input id="email" type="email" autoComplete="email" dir="ltr" aria-invalid={!!errors.email} {...register('email')} /></FormField>
        <FormField label={t('password')} htmlFor="password" error={errors.password?.message} hint="حداقل ۱۰ کاراکتر شامل حرف بزرگ، حرف کوچک و عدد"><Input id="password" type="password" autoComplete="new-password" dir="ltr" aria-invalid={!!errors.password} {...register('password')} /></FormField>
        <FormField label={t('confirmPassword')} htmlFor="confirmPassword" error={errors.confirmPassword?.message}><Input id="confirmPassword" type="password" autoComplete="new-password" dir="ltr" aria-invalid={!!errors.confirmPassword} {...register('confirmPassword')} /></FormField>
        <Button type="submit" className="w-full" loading={isSubmitting}>{t('createAccount')}</Button>
      </form>
    </AuthLayout>
  );
}
