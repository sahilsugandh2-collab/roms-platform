'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  LayoutDashboard, ShoppingCart, ClipboardList, ChefHat, Armchair, UtensilsCrossed, FlaskConical, Boxes, Truck,
  ClipboardCheck, Users, Wallet, BarChart3, ShieldCheck, Bell, Settings, LogOut, Menu as MenuIcon, X, KeyRound, ChevronDown,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { errMsg } from '@/lib/format';
import { Button, ErrorNote, Field, Input, Modal, Spinner } from '@/components/ui';

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  perms: string[];
}

const NAV: { label: string; items: NavItem[] }[] = [
  {
    label: 'Overview',
    items: [{ href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard, perms: ['dashboard:read'] }],
  },
  {
    label: 'Service',
    items: [
      { href: '/pos', label: 'Point of Sale', icon: ShoppingCart, perms: ['pos:operate'] },
      { href: '/orders', label: 'Orders', icon: ClipboardList, perms: ['orders:read'] },
      { href: '/kds', label: 'Kitchen Display', icon: ChefHat, perms: ['kitchen:read'] },
      { href: '/tables', label: 'Tables & QR', icon: Armchair, perms: ['tables:read', 'tables:manage', 'qr:manage'] },
      { href: '/tasks', label: 'Tasks', icon: ClipboardCheck, perms: ['tasks:read', 'tasks:update', 'tasks:manage'] },
    ],
  },
  {
    label: 'Back of House',
    items: [
      { href: '/menu', label: 'Menu', icon: UtensilsCrossed, perms: ['menu:read', 'menu:manage'] },
      { href: '/recipes', label: 'Recipes & Costing', icon: FlaskConical, perms: ['recipes:read', 'recipes:manage'] },
      { href: '/inventory', label: 'Inventory', icon: Boxes, perms: ['inventory:read', 'inventory:adjust', 'inventory:count'] },
      { href: '/procurement', label: 'Procurement', icon: Truck, perms: ['procurement:read', 'procurement:manage', 'procurement:request', 'procurement:receive', 'procurement:pay'] },
      { href: '/quality', label: 'Quality & Hygiene', icon: ShieldCheck, perms: ['quality:read', 'quality:manage', 'quality:verify'] },
    ],
  },
  {
    label: 'Business',
    items: [
      { href: '/finance', label: 'Finance & Cash', icon: Wallet, perms: ['finance:read', 'cash:read', 'cash:operate', 'expenses:create', 'expenses:approve'] },
      { href: '/reports', label: 'Reports', icon: BarChart3, perms: ['reports:read', 'reports:export'] },
      { href: '/employees', label: 'People', icon: Users, perms: ['employees:read', 'employees:manage', 'attendance:mark', 'attendance:read'] },
    ],
  },
  {
    label: 'System',
    items: [
      { href: '/notifications', label: 'Notifications', icon: Bell, perms: ['notifications:read'] },
      { href: '/settings', label: 'Settings & Admin', icon: Settings, perms: ['settings:manage', 'settings:read', 'users:read', 'roles:manage', 'outlets:manage', 'audit:read'] },
    ],
  },
];

const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  general_manager: 'General Manager',
  outlet_manager: 'Outlet Manager',
  sales_ops_manager: 'Sales & Ops Manager',
};

function initials(name?: string | null): string {
  if (!name) return 'U';
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || 'U';
}

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { me, loading, outletId, outlet, setOutletId, logout, canAny } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdError, setPwdError] = useState<unknown>(null);
  const [pwdSaving, setPwdSaving] = useState(false);

  useEffect(() => {
    if (!loading && !me) router.replace('/login');
  }, [loading, me, router]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  const { data: unread } = useQuery({
    queryKey: ['unread-count', me?.user.id],
    queryFn: async () => {
      try {
        const res = await api.get<{ count: number }>('/notifications/unread-count');
        return Number(res?.count ?? 0);
      } catch {
        return 0;
      }
    },
    enabled: !!me && canAny(['notifications:read']),
    refetchInterval: 30_000,
  });

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-2 text-slate-500">
          <Spinner className="h-6 w-6" />
          <span className="text-sm">Loading your workspace…</span>
        </div>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="flex flex-col items-center gap-2 text-slate-500">
          <Spinner className="h-6 w-6" />
          <span className="text-sm">Redirecting to sign in…</span>
        </div>
      </div>
    );
  }

  const roleName = me.assignments[0]?.roleName ?? ROLE_LABEL[me.assignments[0]?.roleCode ?? ''] ?? 'Team member';

  const openPasswordModal = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPwdError(null);
    setPwdOpen(true);
  };

  const submitPassword = async () => {
    setPwdError(null);
    if (newPassword !== confirmPassword) {
      setPwdError(new Error('New passwords do not match.'));
      return;
    }
    setPwdSaving(true);
    try {
      await api.post('/auth/change-password', { currentPassword, newPassword });
      toast.success('Password updated. Other sessions were signed out.');
      setPwdOpen(false);
    } catch (e) {
      setPwdError(e);
    } finally {
      setPwdSaving(false);
    }
  };

  const doLogout = async () => {
    await logout();
    toast.success('Signed out');
    router.replace('/login');
  };

  const groups = NAV.map((g) => ({
    ...g,
    items: g.items.filter((it) => canAny(it.perms)),
  })).filter((g) => g.items.length > 0);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center gap-2.5 border-b border-slate-800 px-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-600 text-white shadow-md shadow-orange-900/30">
          <ChefHat className="h-5 w-5" />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="text-sm font-bold tracking-wide text-white">ROMS</div>
          <div className="truncate text-[11px] text-slate-400">{me.organization.name}</div>
        </div>
        <button type="button" className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 lg:hidden" onClick={() => setSidebarOpen(false)} aria-label="Close navigation">
          <X className="h-4 w-4" />
        </button>
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {groups.map((g) => (
          <div key={g.label}>
            <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-widest text-slate-500">{g.label}</p>
            <div className="space-y-0.5">
              {g.items.map((it) => {
                const active = pathname === it.href || (it.href !== '/dashboard' && pathname.startsWith(`${it.href}/`));
                const Icon = it.icon;
                return (
                  <Link
                    key={it.href}
                    href={it.href}
                    className={cn(
                      'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                      active ? 'bg-orange-600/15 text-orange-400' : 'text-slate-300 hover:bg-slate-800/70 hover:text-white',
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{it.label}</span>
                    {it.href === '/notifications' && unread ? (
                      <span className="ml-auto rounded-full bg-orange-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{unread > 99 ? '99+' : unread}</span>
                    ) : null}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
        {groups.length === 0 ? <p className="px-3 text-xs text-slate-400">No modules are enabled for your role in this outlet.</p> : null}
      </nav>
      <div className="border-t border-slate-800 p-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-700 text-xs font-bold text-white">{initials(me.user.fullName)}</div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-xs font-semibold text-white">{me.user.fullName}</div>
            <div className="truncate text-[11px] text-slate-400">{roleName}</div>
          </div>
          <button type="button" onClick={openPasswordModal} title="Change password" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white">
            <KeyRound className="h-4 w-4" />
          </button>
          <button type="button" onClick={doLogout} title="Sign out" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 bg-slate-900 lg:block">{sidebar}</aside>
      {/* Mobile sidebar */}
      {sidebarOpen ? (
        <>
          <div className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" onClick={() => setSidebarOpen(false)} />
          <aside className="fixed inset-y-0 left-0 z-40 w-64 bg-slate-900 lg:hidden">{sidebar}</aside>
        </>
      ) : null}

      <div className="flex min-h-screen flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <button type="button" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setSidebarOpen(true)} aria-label="Open navigation">
            <MenuIcon className="h-5 w-5" />
          </button>

          <div className="relative">
            <select
              aria-label="Active outlet"
              value={outletId ?? ''}
              onChange={(e) => setOutletId(e.target.value)}
              className="h-9 max-w-[220px] cursor-pointer appearance-none rounded-lg border border-slate-300 bg-white pl-3 pr-8 text-sm font-medium text-slate-800 shadow-sm focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/20 sm:max-w-xs"
            >
              {me.outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          </div>
          {outlet ? <span className="hidden rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-500 sm:inline">{outlet.code}</span> : null}

          <div className="ml-auto flex items-center gap-1.5">
            <Link
              href="/notifications"
              className="relative rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800"
              aria-label="Notifications"
            >
              <Bell className="h-5 w-5" />
              {unread ? (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-orange-600 px-1 text-[9px] font-bold text-white">
                  {unread > 99 ? '99+' : unread}
                </span>
              ) : null}
            </Link>
            <div className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" />
            <div className="hidden text-right sm:block">
              <div className="text-xs font-semibold leading-tight text-slate-800">{me.user.fullName}</div>
              <div className="text-[11px] leading-tight text-slate-500">{roleName}</div>
            </div>
            <Button variant="ghost" size="icon" onClick={openPasswordModal} title="Change password" aria-label="Change password">
              <KeyRound className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="icon" onClick={doLogout} title="Sign out" aria-label="Sign out">
              <LogOut className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 sm:px-6 sm:py-6">{children}</main>
      </div>

      <Modal
        open={pwdOpen}
        onClose={() => setPwdOpen(false)}
        title="Change password"
        description="Use at least 8 characters with at least one letter and one number. Other active sessions will be signed out."
        footer={
          <>
            <Button variant="outline" onClick={() => setPwdOpen(false)}>
              Cancel
            </Button>
            <Button onClick={submitPassword} loading={pwdSaving}>
              Update password
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <ErrorNote error={pwdError} />
          <Field label="Current password" required>
            <Input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="New password" required hint="Minimum 8 characters, with a letter and a number.">
            <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoComplete="new-password" />
          </Field>
          <Field label="Confirm new password" required>
            <Input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
