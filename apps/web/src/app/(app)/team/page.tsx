'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, MailPlus, MoreHorizontal, ShieldOff, Trash2, UserCheck, UserX, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { ConfirmDialog, ErrorState, PageHeader } from '@/components/shared/states';
import { StatusBadge } from '@/components/shared/status-badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api, errorMessage } from '@/lib/api';
import { statusLabel } from '@/lib/i18n';
import type { Invitation, Member, RoleName } from '@/lib/types';
import { formatDate, formatRelative } from '@/lib/utils';

const ASSIGNABLE: RoleName[] = ['ADMIN', 'MANAGER', 'OPERATOR', 'VIEWER'];

export default function TeamPage() {
  const { t, locale, activeOrg, user } = useAuth();
  const qc = useQueryClient();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<RoleName>('OPERATOR');
  const [toRemove, setToRemove] = useState<Member | null>(null);

  const members = useQuery({ queryKey: ['members', activeOrg?.id], queryFn: async () => (await api.get<Member[]>('/members')).data, enabled: !!activeOrg });
  const invitations = useQuery({ queryKey: ['invitations', activeOrg?.id], queryFn: async () => (await api.get<Invitation[]>('/members/invitations')).data, enabled: !!activeOrg });
  const invalidate = () => { qc.invalidateQueries({ queryKey: ['members'] }); qc.invalidateQueries({ queryKey: ['invitations'] }); };

  const invite = useMutation({
    mutationFn: () => api.post<Invitation & { invitationToken?: string }>('/members/invitations', { email: email.trim().toLowerCase(), role }),
    onSuccess: (res) => { toast.success(res.data.invitationToken ? `دعوت‌نامه ساخته شد. لینک (حالت توسعه): /accept-invitation?token=${res.data.invitationToken}` : 'دعوت‌نامه ارسال شد'); setInviteOpen(false); setEmail(''); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const updateMember = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { role?: RoleName; status?: 'ACTIVE' | 'SUSPENDED' } }) => api.patch(`/members/${id}`, patch),
    onSuccess: () => { toast.success(t('updated')); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const removeMember = useMutation({ mutationFn: (id: string) => api.delete(`/members/${id}`), onSuccess: () => { toast.success(t('deleted')); setToRemove(null); invalidate(); }, onError: (e) => toast.error(errorMessage(e)) });
  const revokeInvite = useMutation({ mutationFn: (id: string) => api.delete(`/members/invitations/${id}`), onSuccess: () => { toast.success(t('revoked')); invalidate(); }, onError: (e) => toast.error(errorMessage(e)) });

  return (
    <div>
      <PageHeader title={t('members')} description={activeOrg ? `${t('organization')}: ${activeOrg.name}` : undefined} actions={<Button onClick={() => setInviteOpen(true)} data-testid="invite-member"><MailPlus />{t('inviteMember')}</Button>} />

      <Card className="mb-6 p-4">
        <CardHeader className="p-0 pb-3"><CardTitle>{t('members')}</CardTitle></CardHeader>
        {members.isLoading ? <TableSkeleton rows={4} cols={5} /> : members.isError ? <ErrorState message={errorMessage(members.error)} onRetry={() => members.refetch()} /> : (
          <Table>
            <TableHeader><TableRow><TableHead>{t('name')}</TableHead><TableHead>{t('email')}</TableHead><TableHead>{t('role')}</TableHead><TableHead>{t('status')}</TableHead><TableHead>{t('joinedAt')}</TableHead><TableHead>{t('lastOrder') === 'آخرین خرید' ? 'آخرین ورود' : ''}</TableHead><TableHead className="text-end">{t('actions')}</TableHead></TableRow></TableHeader>
            <TableBody>{(members.data ?? []).map((m) => {
              const isOwner = m.role === 'OWNER';
              const isSelf = m.userId === user?.id;
              return (
                <TableRow key={m.id}>
                  <TableCell><div className="flex items-center gap-2.5"><Avatar className="h-8 w-8"><AvatarFallback>{m.name.slice(0, 1)}</AvatarFallback></Avatar><span className="font-medium">{m.name}{isSelf ? <span className="ms-1 text-xs text-muted">(شما)</span> : null}</span></div></TableCell>
                  <TableCell className="ltr-digits text-muted">{m.email}</TableCell>
                  <TableCell><StatusBadge status={m.role} /></TableCell>
                  <TableCell><StatusBadge status={m.status} /></TableCell>
                  <TableCell className="text-xs text-muted">{formatDate(m.joinedAt, locale)}</TableCell>
                  <TableCell className="text-xs text-muted">{m.lastLoginAt ? formatRelative(m.lastLoginAt, locale) : '—'}</TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      {isOwner || isSelf ? <span className="text-xs text-muted">—</span> : (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label="actions"><MoreHorizontal /></Button></DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuLabel>تغییر نقش</DropdownMenuLabel>
                            {ASSIGNABLE.map((r) => <DropdownMenuItem key={r} onSelect={() => updateMember.mutate({ id: m.id, patch: { role: r } })}>{statusLabel(r, locale)}{m.role === r ? <Check className="ms-auto text-primary" /> : null}</DropdownMenuItem>)}
                            <DropdownMenuSeparator />
                            {m.status === 'ACTIVE' ? <DropdownMenuItem onSelect={() => updateMember.mutate({ id: m.id, patch: { status: 'SUSPENDED' } })}><ShieldOff />{t('suspend')}</DropdownMenuItem> : <DropdownMenuItem onSelect={() => updateMember.mutate({ id: m.id, patch: { status: 'ACTIVE' } })}><UserCheck />{t('reinstate')}</DropdownMenuItem>}
                            <DropdownMenuItem className="text-error focus:text-error" onSelect={() => setToRemove(m)}><Trash2 />{t('removeMember')}</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}</TableBody>
          </Table>
        )}
      </Card>

      <Card className="p-4">
        <CardHeader className="p-0 pb-3"><CardTitle>{t('invitations')}</CardTitle></CardHeader>
        {invitations.isLoading ? <TableSkeleton rows={2} cols={5} /> : (invitations.data ?? []).length === 0 ? <p className="py-6 text-center text-sm text-muted">دعوت‌نامه‌ای وجود ندارد.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>{t('email')}</TableHead><TableHead>{t('role')}</TableHead><TableHead>{t('status')}</TableHead><TableHead>دعوت‌کننده</TableHead><TableHead>انقضا</TableHead><TableHead className="text-end">{t('actions')}</TableHead></TableRow></TableHeader>
            <TableBody>{invitations.data!.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="ltr-digits">{i.email}</TableCell><TableCell><StatusBadge status={i.role} /></TableCell><TableCell><StatusBadge status={i.status} /></TableCell><TableCell className="text-muted">{i.invitedBy}</TableCell><TableCell className="text-xs text-muted">{formatDate(i.expiresAt, locale)}</TableCell>
                <TableCell><div className="flex justify-end">{i.status === 'PENDING' ? <Button size="sm" variant="ghost" className="text-error hover:text-error" onClick={() => revokeInvite.mutate(i.id)} loading={revokeInvite.isPending}><X />{t('revoke')}</Button> : null}</div></TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        )}
      </Card>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('inviteMember')}</DialogTitle><DialogDescription>یک ایمیل دعوت‌نامه با لینک عضویت (اعتبار ۷ روز) دریافت می‌کند. نقش‌های قابل تخصیص توسط شما محدود به نقش خودتان است.</DialogDescription></DialogHeader>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) { toast.error('ایمیل معتبر وارد کنید'); return; } invite.mutate(); }}>
            <div className="space-y-1.5"><Label htmlFor="inv-email">{t('email')}</Label><Input id="inv-email" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} data-testid="invite-email" /></div>
            <div className="space-y-1.5"><Label>{t('role')}</Label><Select value={role} onValueChange={(v) => setRole(v as RoleName)}><SelectTrigger data-testid="invite-role"><SelectValue /></SelectTrigger><SelectContent>{ASSIGNABLE.map((r) => <SelectItem key={r} value={r}>{statusLabel(r, locale)}</SelectItem>)}</SelectContent></Select></div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>{t('cancel')}</Button><Button type="submit" loading={invite.isPending} data-testid="invite-submit">{t('inviteMember')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {toRemove ? <ConfirmDialog title={t('removeMember')} description={`«${toRemove.name}» از سازمان حذف شود؟`} confirmLabel={t('yesDelete')} onCancel={() => setToRemove(null)} onConfirm={() => removeMember.mutate(toRemove.id)} loading={removeMember.isPending} /> : null}
      {updateMember.isPending ? null : <UserX className="hidden" />}
    </div>
  );
}
