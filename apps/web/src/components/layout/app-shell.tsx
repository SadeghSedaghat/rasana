'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Bell, Building2, Check, ChevronDown, CreditCard, FileClock, FolderTree, LayoutDashboard, LogOut, Menu, Package, Plug, Settings, ShieldCheck, ShoppingCart, User, Users, BarChart3, X, Languages } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@/components/providers';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { api, errorMessage } from '@/lib/api';
import type { NotificationItem } from '@/lib/types';
import { cn } from '@/lib/utils';
import type { TranslationKey } from '@/lib/i18n';

const NAV: { href: string; key: TranslationKey; icon: typeof LayoutDashboard; perm?: string }[] = [
  { href: '/dashboard', key: 'dashboard', icon: LayoutDashboard },
  { href: '/products', key: 'products', icon: Package, perm: 'products:read' },
  { href: '/categories', key: 'categories', icon: FolderTree, perm: 'categories:read' },
  { href: '/orders', key: 'orders', icon: ShoppingCart, perm: 'orders:read' },
  { href: '/customers', key: 'customers', icon: Users, perm: 'customers:read' },
  { href: '/analytics', key: 'analytics', icon: BarChart3, perm: 'analytics:read' },
  { href: '/integrations', key: 'integrations', icon: Plug, perm: 'integrations:read' },
  { href: '/team', key: 'team', icon: Users, perm: 'members:read' },
  { href: '/roles', key: 'roles', icon: ShieldCheck, perm: 'roles:read' },
  { href: '/audit-logs', key: 'auditLogs', icon: FileClock, perm: 'audit:read' },
  { href: '/notifications', key: 'notifications', icon: Bell },
  { href: '/settings', key: 'settings', icon: Settings, perm: 'settings:read' },
];

const SECONDARY_NAV: { href: string; key: TranslationKey; icon: typeof User }[] = [
  { href: '/profile', key: 'profile', icon: User },
  { href: '/payments', key: 'payment', icon: CreditCard },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { user, loading, memberships, activeOrg, setActiveOrg, logout, t, locale, setLocale } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    if (!loading && !user) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [loading, user, router, pathname]);

  useEffect(() => {
    if (!loading && user && memberships.length === 0) router.replace('/select-organization');
  }, [loading, user, memberships.length, router]);

  useEffect(() => { setMobileOpen(false); }, [pathname]);

  const { data: unread, refetch: refetchUnread } = useQuery({
    queryKey: ['notifications-unread', activeOrg?.id],
    enabled: !!user && !!activeOrg,
    refetchInterval: 60_000,
    queryFn: async () => {
      const res = await api.get<NotificationItem[]>('/notifications', { unread: 'true', perPage: 1 });
      return Number(res.meta?.total ?? 0);
    },
  });

  useEffect(() => { if (activeOrg?.id && user) void refetchUnread(); }, [pathname, activeOrg?.id, user, refetchUnread]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" aria-label={t('loading')} />
      </div>
    );
  }
  if (memberships.length === 0) return null;


  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center gap-2.5 border-b border-border px-5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-sm font-bold text-white shadow-glow">ر</div>
        <div className="leading-tight">
          <p className="text-sm font-semibold">{t('appName')}</p>
          <p className="text-[11px] text-muted">Rasana</p>
        </div>
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto p-3" aria-label="Main navigation">
        {NAV.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href} className={cn('group flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors', active ? 'bg-primary/15 text-foreground shadow-[inset_2px_0_0_#6366F1] rtl:shadow-[inset_-2px_0_0_#6366F1]' : 'text-muted hover:bg-surface-2 hover:text-foreground')} aria-current={active ? 'page' : undefined} data-testid={`nav-${item.href.slice(1)}`}>
              <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-indigo-400' : 'text-muted-foreground group-hover:text-foreground')} />
              <span className="flex-1">{t(item.key)}</span>
              {item.href === '/notifications' && unread ? <Badge variant="default" className="px-1.5 py-0 text-[10px]">{new Intl.NumberFormat('fa-IR').format(unread)}</Badge> : null}
            </Link>
          );
        })}
        <div className="my-3 h-px bg-border" />
        {SECONDARY_NAV.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link key={item.href} href={item.href} className={cn('flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors', active ? 'bg-primary/15 text-foreground' : 'text-muted hover:bg-surface-2 hover:text-foreground')} data-testid={`nav-${item.href.slice(1)}`}>
              <Icon className="h-4 w-4 shrink-0" /><span>{t(item.key)}</span>
            </Link>
          );
        })}
      </nav>
      <div className="border-t border-border p-3">
        <div className="flex items-center gap-2 rounded-md bg-surface-2 px-3 py-2">
          <Building2 className="h-4 w-4 text-muted" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium">{activeOrg?.name}</p>
            <p className="text-[11px] text-muted">{t('role')}: {activeOrg ? statusRole(activeOrg.role, locale) : ''}</p>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex min-h-screen">
        <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-[60] focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-white">{t('skipToContent')}</a>
        {/* Desktop sidebar */}
        <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 border-e border-border bg-surface lg:block">{sidebar}</aside>
        {/* Mobile drawer */}
        {mobileOpen ? (
          <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
            <div className="absolute inset-0 bg-black/70" onClick={() => setMobileOpen(false)} />
            <aside className="absolute inset-y-0 start-0 w-72 border-e border-border bg-surface">
              <button className="absolute end-3 top-4 rounded-md p-1 text-muted hover:bg-surface-2" onClick={() => setMobileOpen(false)} aria-label="Close menu"><X className="h-5 w-5" /></button>
              {sidebar}
            </aside>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-1 flex-col lg:ps-64">
          <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border bg-background/80 px-4 backdrop-blur-md sm:px-6">
            <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label={t('menu')}><Menu /></Button>

            {/* Organization switcher */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="max-w-[220px] gap-2" data-testid="org-switcher">
                  <Building2 className="text-muted" /><span className="truncate">{activeOrg?.name}</span><ChevronDown className="opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-64">
                <DropdownMenuLabel>{t('switchOrg')}</DropdownMenuLabel>
                {memberships.map((m) => (
                  <DropdownMenuItem key={m.id} onSelect={() => { setActiveOrg(m.id); toast.success(`${t('organization')}: ${m.name}`); }}>
                    <span className="flex-1 truncate">{m.name}</span>
                    {m.id === activeOrg?.id ? <Check className="text-primary" /> : null}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild><Link href="/select-organization"><Building2 />{t('selectOrganization')}</Link></DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <div className="flex-1" />

            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon" onClick={() => setLocale(locale === 'fa' ? 'en' : 'fa')} aria-label="Language"><Languages /></Button>
              </TooltipTrigger>
              <TooltipContent>{locale === 'fa' ? 'English' : 'فارسی'}</TooltipContent>
            </Tooltip>
            <Button variant="ghost" size="icon" asChild aria-label={t('notifications')}>
              <Link href="/notifications" className="relative"><Bell />{unread ? <span className="absolute end-1.5 top-1.5 h-2 w-2 rounded-full bg-error" /> : null}</Link>
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-2 rounded-full p-0.5 focus-visible:ring-2 focus-visible:ring-primary" aria-label={t('profile')} data-testid="user-menu">
                  <Avatar><AvatarFallback>{user.name.slice(0, 1)}</AvatarFallback></Avatar>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel>
                  <p className="text-sm font-medium text-foreground">{user.name}</p>
                  <p className="truncate text-xs text-muted ltr-digits">{user.email}</p>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild><Link href="/profile"><User />{t('profile')}</Link></DropdownMenuItem>
                <DropdownMenuItem asChild><Link href="/settings"><Settings />{t('settings')}</Link></DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={async () => { await logout(); toast.success(t('logout')); router.replace('/login'); }} className="text-error focus:text-error" data-testid="logout"><LogOut />{t('logout')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>

          <main id="main-content" className="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
        </div>
      </div>
    </TooltipProvider>
  );
}

function statusRole(role: string, locale: 'fa' | 'en'): string {
  const map: Record<string, string> = { OWNER: locale === 'fa' ? 'مالک' : 'Owner', ADMIN: locale === 'fa' ? 'مدیر' : 'Admin', MANAGER: locale === 'fa' ? 'سرپرست' : 'Manager', OPERATOR: locale === 'fa' ? 'اپراتور' : 'Operator', VIEWER: locale === 'fa' ? 'بازدیدکننده' : 'Viewer' };
  return map[role] ?? role;
}

