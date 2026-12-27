'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, KeyRound, Laptop, LogOut, Save } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { ConfirmDialog, ErrorState, PageHeader } from '@/components/shared/states';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TableSkeleton } from '@/components/ui/skeleton';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';
import { formatDate, formatRelative } from '@/lib/utils';

interface Session { id: string; familyId: string; userAgent: string | null; createdAt: string; lastUsedAt: string | null; expiresAt: string; current: boolean }

export default function ProfilePage() {
  const { t, locale, user, refreshUser, logout, setLocale } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(user?.name ?? '');
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [verifyInfo, setVerifyInfo] = useState<string | null>(null);

  const sessions = useQuery({ queryKey: ['sessions'], queryFn: async () => (await api.get<Session[]>('/auth/sessions', undefined, { noOrg: true })).data });

  const saveProfile = useMutation({
    mutationFn: () => api.patch('/profile', { name: name.trim() }, { noOrg: true }),
    onSuccess: async () => { toast.success(t('saved')); await refreshUser(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const uploadAvatar = useMutation({
    mutationFn: (file: File) => { const fd = new FormData(); fd.append('file', file); return api.upload('/profile/avatar', fd); },
    onSuccess: async () => { toast.success(t('saved')); await refreshUser(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const changePassword = useMutation({
    mutationFn: () => api.post('/auth/change-password', { currentPassword: pw.current, newPassword: pw.next }, { noOrg: true }),
    onSuccess: async () => { toast.success(t('passwordChanged')); setPw({ current: '', next: '', confirm: '' }); await logout(); router.replace('/login'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/auth/sessions/${id}`, { noOrg: true }),
    onSuccess: () => { toast.success(t('revoked')); setRevokeId(null); qc.invalidateQueries({ queryKey: ['sessions'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const resend = useMutation({
    mutationFn: () => api.post<{ sent: boolean }>('/auth/resend-verification', { email: user!.email }, { noRefresh: true, noOrg: true }),
    onSuccess: () => { setVerifyInfo(t('verifyEmailSent')); toast.success(t('verifyEmailSent')); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const logoutAll = async () => { try { await api.post('/auth/logout-all', {}, { noOrg: true }); await logout(); router.replace('/login'); } catch (e) { toast.error(errorMessage(e)); } };

  if (!user) return null;

  return (
    <div>
      <PageHeader title={t('profile')} description={user.email} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>اطلاعات حساب</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-4">
              <Avatar className="h-16 w-16"><AvatarImage src={user.avatarUrl ?? undefined} alt={user.name} /><AvatarFallback className="text-lg">{user.name.slice(0, 1)}</AvatarFallback></Avatar>
              <div><Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} loading={uploadAvatar.isPending}><Camera />تغییر تصویر</Button><input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadAvatar.mutate(f); e.target.value = ''; }} /><p className="mt-1 text-xs text-muted">JPEG/PNG/WebP/GIF حداکثر ۲ مگابایت</p></div>
            </div>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (name.trim().length < 2) { toast.error('نام حداقل ۲ حرف است'); return; } saveProfile.mutate(); }}>
              <div className="space-y-1.5"><Label htmlFor="p-name">{t('name')}</Label><Input id="p-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="p-email">{t('email')}</Label><Input id="p-email" dir="ltr" value={user.email} disabled /></div>
              <div className="flex items-center gap-2 text-sm">{user.emailVerified ? <Badge variant="success">{t('emailVerified')}</Badge> : (<><Badge variant="warning">{t('verificationPending')}</Badge><Button type="button" size="sm" variant="outline" onClick={() => resend.mutate()} loading={resend.isPending}>{t('resendVerification')}</Button></>)}</div>
              {verifyInfo ? <p className="text-xs text-success">{verifyInfo}</p> : null}
              <div className="flex items-center gap-2"><Button type="submit" loading={saveProfile.isPending}><Save />{t('save')}</Button><Button type="button" variant="ghost" size="sm" onClick={() => setLocale(locale === 'fa' ? 'en' : 'fa')}>{locale === 'fa' ? 'English UI' : 'رابط فارسی'}</Button></div>
            </form>
          </CardContent>
        </Card>

        <Card id="security">
          <CardHeader><CardTitle className="flex items-center gap-2"><KeyRound className="h-4 w-4" />{t('changePassword')}</CardTitle><CardDescription>پس از تغییر رمز عبور، از همه دستگاه‌ها خارج می‌شوید.</CardDescription></CardHeader>
          <CardContent>
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (pw.next !== pw.confirm) { toast.error('تکرار رمز عبور مطابقت ندارد'); return; } if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{10,128}$/.test(pw.next)) { toast.error('رمز عبور حداقل ۱۰ کاراکتر شامل حرف بزرگ، حرف کوچک و عدد باشد'); return; } changePassword.mutate(); }}>
              <div className="space-y-1.5"><Label htmlFor="pw-cur">{t('currentPassword')}</Label><Input id="pw-cur" type="password" dir="ltr" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></div>
              <div className="space-y-1.5"><Label htmlFor="pw-new">{t('newPassword')}</Label><Input id="pw-new" type="password" dir="ltr" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></div>
              <div className="space-y-1.5"><Label htmlFor="pw-conf">{t('confirmPassword')}</Label><Input id="pw-conf" type="password" dir="ltr" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></div>
              <Button type="submit" loading={changePassword.isPending}>{t('changePassword')}</Button>
            </form>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex-row items-center justify-between"><div><CardTitle className="flex items-center gap-2"><Laptop className="h-4 w-4" />{t('activeSessions')}</CardTitle><CardDescription>هر دستگاه یک نشست با توکن چرخشی مستقل دارد.</CardDescription></div><Button variant="outline" size="sm" className="text-error hover:text-error" onClick={logoutAll}><LogOut />{t('logoutAll')}</Button></CardHeader>
          <CardContent>
            {sessions.isLoading ? <TableSkeleton rows={2} cols={4} /> : sessions.isError ? <ErrorState message={errorMessage(sessions.error)} onRetry={() => sessions.refetch()} /> : (
              <ul className="space-y-2">
                {(sessions.data ?? []).map((s) => (
                  <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3 text-sm">
                    <Laptop className="h-4 w-4 text-muted" />
                    <div className="min-w-0 flex-1"><p className="truncate">{s.userAgent ?? 'دستگاه ناشناس'}</p><p className="text-xs text-muted">ایجاد: {formatDate(s.createdAt, locale, true)} · آخرین استفاده: {s.lastUsedAt ? formatRelative(s.lastUsedAt, locale) : '—'}</p></div>
                    {s.current ? <Badge variant="success">{t('currentSession')}</Badge> : <Button size="sm" variant="outline" onClick={() => setRevokeId(s.id)}>{t('revokeSession')}</Button>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
      {revokeId ? <ConfirmDialog title={t('revokeSession')} description="این نشست باطل شود؟ دستگاه مربوطه باید دوباره وارد شود." confirmLabel={t('yesDelete')} onCancel={() => setRevokeId(null)} onConfirm={() => revoke.mutate(revokeId)} loading={revoke.isPending} /> : null}
      {statusLabel('ACTIVE', locale) ? null : null}
    </div>
  );
}
