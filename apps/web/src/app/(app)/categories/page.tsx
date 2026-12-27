'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit, FolderTree, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { ConfirmDialog, EmptyState, ErrorState, PageHeader } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { api, errorMessage } from '@/lib/api';
import type { Category } from '@/lib/types';
import { formatNumber } from '@/lib/utils';

export default function CategoriesPage() {
  const { t, locale, activeOrg } = useAuth();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Category | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState('');
  const [toDelete, setToDelete] = useState<Category | null>(null);

  const query = useQuery({ queryKey: ['categories', activeOrg?.id], queryFn: async () => (await api.get<Category[]>('/categories')).data, enabled: !!activeOrg });
  const invalidate = () => { qc.invalidateQueries({ queryKey: ['categories'] }); qc.invalidateQueries({ queryKey: ['products-list'] }); };
  const save = useMutation({
    mutationFn: async () => editing ? api.patch(`/categories/${editing.id}`, { name, description: description || undefined, parentId: parentId || null }) : api.post('/categories', { name, description: description || undefined, parentId: parentId || undefined }),
    onSuccess: () => { toast.success(editing ? t('updated') : t('created')); setOpen(false); invalidate(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({ mutationFn: (id: string) => api.delete(`/categories/${id}`), onSuccess: () => { toast.success(t('deleted')); setToDelete(null); invalidate(); }, onError: (e) => toast.error(errorMessage(e)) });

  const openCreate = () => { setEditing(null); setName(''); setDescription(''); setParentId(''); setOpen(true); };
  const openEdit = (c: Category) => { setEditing(c); setName(c.name); setDescription(c.description ?? ''); setParentId(c.parentId ?? ''); setOpen(true); };
  const list = query.data ?? [];
  const nameOf = (id: string | null | undefined) => list.find((c) => c.id === id)?.name ?? '—';

  return (
    <div>
      <PageHeader title={t('categories')} actions={<Button onClick={openCreate}><Plus />{t('newCategory')}</Button>} />
      <Card className="p-4">
        {query.isLoading ? <TableSkeleton rows={5} cols={4} /> : null}
        {query.isError ? <ErrorState message={errorMessage(query.error)} onRetry={() => query.refetch()} retryLabel={t('retry')} /> : null}
        {query.data && list.length === 0 ? <EmptyState title={t('noData')} description="هنوز دسته‌بندی‌ای ایجاد نشده است." icon={<FolderTree className="h-5 w-5" />} action={<Button onClick={openCreate}><Plus />{t('newCategory')}</Button>} /> : null}
        {list.length > 0 ? (
          <Table>
            <TableHeader><TableRow><TableHead>{t('name')}</TableHead><TableHead>{t('parentCategory')}</TableHead><TableHead>{t('products')}</TableHead><TableHead>منبع</TableHead><TableHead className="text-end">{t('actions')}</TableHead></TableRow></TableHeader>
            <TableBody>{list.map((c) => (
              <TableRow key={c.id}>
                <TableCell><p className="font-medium">{c.name}</p>{c.description ? <p className="text-xs text-muted">{c.description}</p> : null}</TableCell>
                <TableCell className="text-muted">{c.parentId ? nameOf(c.parentId) : t('none')}</TableCell>
                <TableCell>{formatNumber(c.productCount ?? 0, locale)}</TableCell>
                <TableCell>{c.externalProvider ? <Badge variant="secondary">{c.externalProvider === 'BASALAM' ? 'باسلام' : c.externalProvider} #{c.externalId}</Badge> : <Badge variant="outline">داخلی</Badge>}</TableCell>
                <TableCell><div className="flex justify-end gap-1"><Button size="icon" variant="ghost" aria-label={t('edit')} onClick={() => openEdit(c)}><Edit /></Button><Button size="icon" variant="ghost" className="text-error hover:text-error" aria-label={t('delete')} onClick={() => setToDelete(c)}><Trash2 /></Button></div></TableCell>
              </TableRow>
            ))}</TableBody>
          </Table>
        ) : null}
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing ? t('editCategory') : t('newCategory')}</DialogTitle><DialogDescription>دسته‌بندی‌های واردشده از باسلام قابل حذف نیستند اما می‌توانید نام آن‌ها را ویرایش کنید.</DialogDescription></DialogHeader>
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (name.trim().length < 2) { toast.error('نام دسته‌بندی حداقل ۲ حرف است'); return; } save.mutate(); }}>
            <div className="space-y-1.5"><Label htmlFor="cat-name">{t('name')}</Label><Input id="cat-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="cat-desc">{t('description')}</Label><Textarea id="cat-desc" value={description} onChange={(e) => setDescription(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="cat-parent">{t('parentCategory')}</Label>
              <select id="cat-parent" value={parentId} onChange={(e) => setParentId(e.target.value)} className="flex h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-primary">
                <option value="">{t('none')}</option>
                {list.filter((c) => c.id !== editing?.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <DialogFooter><Button type="button" variant="outline" onClick={() => setOpen(false)}>{t('cancel')}</Button><Button type="submit" loading={save.isPending}>{t('save')}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {toDelete ? <ConfirmDialog title={t('delete')} description={`دسته‌بندی «${toDelete.name}» حذف شود؟`} confirmLabel={t('yesDelete')} onCancel={() => setToDelete(null)} onConfirm={() => remove.mutate(toDelete.id)} loading={remove.isPending} /> : null}
    </div>
  );
}
