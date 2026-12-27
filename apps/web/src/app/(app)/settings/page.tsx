'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Building2, Lock, Settings2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { ErrorState, PageHeader } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, errorMessage } from '@/lib/api';
import type { OrgDetails, OrgSettings } from '@/lib/types';

const CURRENCIES = ['IRT', 'IRR', 'USD', 'EUR'];
const TIMEZONES = ['Asia/Tehran', 'UTC', 'Asia/Dubai', 'Europe/Istanbul', 'Europe/London', 'America/New_York'];

export default function SettingsPage() {
  const { t, activeOrg, refreshUser, logout } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const [form, setForm] = useState<OrgSettings | null>(null);
  const [orgForm, setOrgForm] = useState({ name: '', description: '', slug: '' });
  const [confirmName, setConfirmName] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);

  const org = useQuery({ queryKey: ['org-current', activeOrg?.id], queryFn: async () => (await api.get<OrgDetails>('/organizations/current')).data, enabled: !!activeOrg });
  const settings = useQuery({ queryKey: ['settings', activeOrg?.id], queryFn: async () => (await api.get<OrgSettings>('/settings')).data, enabled: !!activeOrg });

  useEffect(() => { if (settings.data) setForm(settings.data); }, [settings.data]);
  useEffect(() => { if (org.data) setOrgForm({ name: org.data.name, description: org.data.description ?? '', slug: org.data.slug }); }, [org.data]);

  const saveOrg = useMutation({
    mutationFn: () => api.patch('/organizations/current', { name: orgForm.name.trim(), description: orgForm.description.trim() || undefined }),
    onSuccess: async () => { toast.success(t('saved')); await refreshUser(); qc.invalidateQueries({ queryKey: ['org-current'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const saveSettings = useMutation({
    mutationFn: () => api.patch('/settings', { ...form!, orderPrefix: form!.orderPrefix.toUpperCase() }),
    onSuccess: () => { toast.success(t('saved')); qc.invalidateQueries({ queryKey: ['settings'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const deleteOrg = useMutation({
    mutationFn: () => api.delete('/organizations/current', { body: { confirmName } }),
    onSuccess: async () => { toast.success(t('deleted')); setDeleteOpen(false); await refreshUser(); qc.clear(); router.replace('/select-organization'); },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const isOwner = activeOrg?.role === 'OWNER';

  return (
    <div>
      <PageHeader title={t('settings')} />
      <Tabs defaultValue="general">
        <TabsList><TabsTrigger value="general"><Settings2 className="h-3.5 w-3.5" />{t('generalSettings')}</TabsTrigger><TabsTrigger value="org"><Building2 className="h-3.5 w-3.5" />{t('organizationSettings')}</TabsTrigger><TabsTrigger value="security"><Lock className="h-3.5 w-3.5" />{t('securitySettings')}</TabsTrigger></TabsList>

        <TabsContent value="general">
          <Card>
            <CardHeader><CardTitle>{t('generalSettings')}</CardTitle><CardDescription>پیش‌فرض‌های سازمان برای واحد پول، منطقه زمانی، شماره‌گذاری سفارش و اعلان‌ها.</CardDescription></CardHeader>
            <CardContent>
              {settings.isLoading || !form ? <Skeleton className="h-64 w-full" /> : settings.isError ? <ErrorState message={errorMessage(settings.error)} onRetry={() => settings.refetch()} /> : (
                <form className="grid max-w-2xl gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!/^[A-Z0-9-]{1,10}$/.test(form.orderPrefix.toUpperCase())) { toast.error('پیشوند سفارش فقط حروف بزرگ انگلیسی، عدد و خط تیره (۱ تا ۱۰ کاراکتر)'); return; } saveSettings.mutate(); }}>
                  <div className="space-y-1.5"><Label>{t('currency')}</Label><Select value={form.currency} onValueChange={(v) => setForm({ ...form, currency: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{CURRENCIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select></div>
                  <div className="space-y-1.5"><Label>{t('timezone')}</Label><Select value={TIMEZONES.includes(form.timezone) ? form.timezone : TIMEZONES[0]} onValueChange={(v) => setForm({ ...form, timezone: v })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{TIMEZONES.map((z) => <SelectItem key={z} value={z}>{z}</SelectItem>)}</SelectContent></Select></div>
                  <div className="space-y-1.5"><Label htmlFor="s-lang">{t('language')}</Label><Select value={form.locale} onValueChange={(v) => setForm({ ...form, locale: v })}><SelectTrigger id="s-lang"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="fa">فارسی</SelectItem><SelectItem value="en">English</SelectItem></SelectContent></Select></div>
                  <div className="space-y-1.5"><Label htmlFor="s-prefix">{t('orderPrefix')}</Label><Input id="s-prefix" dir="ltr" value={form.orderPrefix} onChange={(e) => setForm({ ...form, orderPrefix: e.target.value })} /></div>
                  <div className="space-y-1.5"><Label htmlFor="s-threshold">{t('lowStockThreshold')}</Label><Input id="s-threshold" dir="ltr" type="number" min={0} value={form.lowStockThreshold} onChange={(e) => setForm({ ...form, lowStockThreshold: Number(e.target.value) })} /></div>
                  <div className="space-y-3 sm:col-span-2">
                    <ToggleRow label={t('notifyNewOrder')} checked={form.notifyOnNewOrder} onChange={(v) => setForm({ ...form, notifyOnNewOrder: v })} />
                    <ToggleRow label={t('notifyLowStock')} checked={form.notifyOnLowStock} onChange={(v) => setForm({ ...form, notifyOnLowStock: v })} />
                    <ToggleRow label={t('notifySyncFailure')} checked={form.notifyOnSyncFailure} onChange={(v) => setForm({ ...form, notifyOnSyncFailure: v })} />
                  </div>
                  <div className="sm:col-span-2"><Button type="submit" loading={saveSettings.isPending}>{t('save')}</Button></div>
                </form>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="org">
          <Card>
            <CardHeader><CardTitle>{t('organizationSettings')}</CardTitle><CardDescription>نام و توضیحات سازمان. شناسه یکتای سازمان (slug) پس از ایجاد قابل تغییر نیست.</CardDescription></CardHeader>
            <CardContent>
              {org.isLoading ? <Skeleton className="h-48 w-full" /> : org.isError ? <ErrorState message={errorMessage(org.error)} onRetry={() => org.refetch()} /> : (
                <form className="max-w-xl space-y-4" onSubmit={(e) => { e.preventDefault(); if (orgForm.name.trim().length < 2) { toast.error('نام سازمان حداقل ۲ حرف است'); return; } saveOrg.mutate(); }}>
                  <div className="space-y-1.5"><Label htmlFor="o-name">{t('name')}</Label><Input id="o-name" value={orgForm.name} onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })} /></div>
                  <div className="space-y-1.5"><Label htmlFor="o-slug">Slug</Label><Input id="o-slug" dir="ltr" value={orgForm.slug} disabled /></div>
                  <div className="space-y-1.5"><Label htmlFor="o-desc">{t('description')}</Label><Input id="o-desc" value={orgForm.description} onChange={(e) => setOrgForm({ ...orgForm, description: e.target.value })} /></div>
                  <Button type="submit" loading={saveOrg.isPending}>{t('save')}</Button>
                </form>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="security">
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>{t('securitySettings')}</CardTitle><CardDescription>تغییر رمز عبور همه نشست‌های فعال را باطل می‌کند. مدیریت نشست‌ها در صفحه پروفایل در دسترس است.</CardDescription></CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                <Button asChild variant="outline"><a href="/profile#security">{t('changePassword')}</a></Button>
                <Button variant="outline" onClick={async () => { try { await api.post('/auth/logout-all', {}, { noOrg: true }); toast.success(t('logoutAll')); await logout(); router.replace('/login'); } catch (e) { toast.error(errorMessage(e)); } }}>{t('logoutAll')}</Button>
              </CardContent>
            </Card>
            <Card className="border-error/40">
              <CardHeader><CardTitle className="flex items-center gap-2 text-error"><AlertTriangle className="h-4 w-4" />{t('dangerZone')}</CardTitle><CardDescription>{isOwner ? t('deleteOrganizationWarning') : 'فقط مالک سازمان می‌تواند سازمان را حذف کند.'}</CardDescription></CardHeader>
              <CardContent><Button variant="destructive" disabled={!isOwner} onClick={() => { setConfirmName(''); setDeleteOpen(true); }}>{t('deleteOrganization')}</Button></CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('deleteOrganization')}</DialogTitle><DialogDescription>{t('deleteOrganizationWarning')}</DialogDescription></DialogHeader>
          <div className="space-y-2"><Label htmlFor="confirm-org">نام سازمان را برای تأیید وارد کنید: <span className="font-semibold">{org.data?.name}</span></Label><Input id="confirm-org" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} /></div>
          <DialogFooter><Button variant="outline" onClick={() => setDeleteOpen(false)}>{t('cancel')}</Button><Button variant="destructive" disabled={confirmName !== org.data?.name} loading={deleteOrg.isPending} onClick={() => deleteOrg.mutate()}>{t('yesDelete')}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <div className="flex items-center justify-between rounded-md border border-border px-3 py-2"><span className="text-sm">{label}</span><Switch checked={checked} onCheckedChange={onChange} aria-label={label} /></div>;
}
