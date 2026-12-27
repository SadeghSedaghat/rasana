'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Building2, Check, LogOut, Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { AuthLayout, FormField } from '@/components/shared/auth-layout';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';

export default function SelectOrganizationPage() {
  const { user, loading, memberships, activeOrg, setActiveOrg, refreshUser, logout, t, locale } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { if (!loading && !user) router.replace('/login'); }, [loading, user, router]);

  const createOrg = useMutation({
    mutationFn: async () => (await api.post<{ id: string; name: string }>('/organizations', { name }, { noOrg: true })).data,
    onSuccess: async (org) => {
      await refreshUser();
      setActiveOrg(org.id);
      qc.clear();
      toast.success(t('created'));
      router.replace('/dashboard');
    },
    onError: (err) => setError(errorMessage(err)),
  });

  if (loading || !user) return <div className="flex min-h-screen items-center justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" /></div>;

  return (
    <AuthLayout title={t('selectOrganization')} subtitle={`${user.name} · ${user.email}`} footer={<button className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-foreground" onClick={async () => { await logout(); router.replace('/login'); }}><LogOut className="h-4 w-4" />{t('logout')}</button>}>
      <div className="space-y-6">
        {memberships.length > 0 ? (
          <div className="space-y-2" role="list">
            {memberships.map((m) => (
              <button key={m.id} role="listitem" data-testid={`org-option-${m.slug}`} onClick={() => { setActiveOrg(m.id); router.replace('/dashboard'); }} className="flex w-full items-center gap-3 rounded-lg border border-border bg-background p-3 text-start transition-colors hover:border-primary/60 hover:bg-surface-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary/15 text-indigo-300"><Building2 className="h-4 w-4" /></div>
                <div className="min-w-0 flex-1"><p className="truncate font-medium">{m.name}</p><p className="text-xs text-muted">{statusLabel(m.role, locale)}{m.memberCount ? ` · ${new Intl.NumberFormat('fa-IR').format(m.memberCount)} عضو` : ''}</p></div>
                {m.id === activeOrg?.id ? <Check className="h-4 w-4 text-primary" /> : null}
              </button>
            ))}
          </div>
        ) : <p className="text-center text-sm text-muted">{t('noOrganizations')}</p>}

        <div className="rounded-lg border border-border bg-background p-4">
          <p className="mb-3 flex items-center gap-2 text-sm font-medium"><Plus className="h-4 w-4 text-primary" />{t('newOrganization')}</p>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setError(null); if (name.trim().length < 2) { setError('نام سازمان حداقل ۲ حرف باشد'); return; } createOrg.mutate(); }}>
            <FormField label={t('name')} htmlFor="org-name" error={error ?? undefined}><Input id="org-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="مثلاً فروشگاه من" /></FormField>
            <Button type="submit" className="w-full" loading={createOrg.isPending}>{t('create')}</Button>
          </form>
        </div>
      </div>
    </AuthLayout>
  );
}

void Card;
