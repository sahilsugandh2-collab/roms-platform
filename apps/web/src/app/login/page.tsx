'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { ChefHat, Lock, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { ApiError } from '@/lib/api';
import { DEMO_ACCOUNTS } from '@roms/shared-types';
import { Button, ErrorNote, Field, Input } from '@/components/ui';

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  general_manager: 'General Manager',
  outlet_manager: 'Outlet Manager',
  sales_ops_manager: 'Sales & Ops Manager',
  floor_manager: 'Floor Manager',
  cashier: 'Cashier',
  waiter: 'Waiter',
  kitchen_manager: 'Kitchen Manager',
  head_chef: 'Head Chef',
  chef: 'Chef',
  inventory_manager: 'Inventory Manager',
  purchase_manager: 'Purchase Manager',
  accounts_manager: 'Accounts Manager',
  quality_manager: 'Quality Manager',
  hr_manager: 'HR Manager',
};

function LoginForm() {
  const router = useRouter();
  const search = useSearchParams();
  const { login, me, loading } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [needMfa, setNeedMfa] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [showDemo, setShowDemo] = useState(false);

  const nextPath = search.get('next') || '/dashboard';

  useEffect(() => {
    if (!loading && me) router.replace(nextPath);
  }, [loading, me, nextPath, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError(new Error('Enter your email and password.'));
      return;
    }
    setBusy(true);
    try {
      await login(email.trim(), password, needMfa ? mfaCode.trim() : undefined);
      toast.success('Welcome back!');
      router.replace(nextPath);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'MFA_REQUIRED') {
        setNeedMfa(true);
        setError(new Error('Enter the 6-digit code from your authenticator app.'));
      } else {
        setError(err);
      }
    } finally {
      setBusy(false);
    }
  };

  const demo = (Array.isArray(DEMO_ACCOUNTS) ? DEMO_ACCOUNTS : []) as { email: string; role: string }[];

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      {/* Brand panel */}
      <div className="relative hidden flex-col justify-between overflow-hidden bg-slate-900 p-10 text-white lg:flex">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-orange-600/20 blur-3xl" />
        <div className="absolute -bottom-24 -left-24 h-96 w-96 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-orange-600 shadow-lg shadow-orange-900/40">
            <ChefHat className="h-6 w-6" />
          </div>
          <div>
            <div className="text-lg font-bold tracking-wide">ROMS</div>
            <div className="text-xs text-slate-400">Restaurant Operations Management</div>
          </div>
        </div>
        <div className="relative max-w-md">
          <h1 className="text-4xl font-bold leading-tight tracking-tight">
            One workspace for every outlet, every shift.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-300">
            Point of sale, kitchen display, table QR ordering, recipe-linked inventory, procurement, cash control, quality audits and
            people operations — with role-based access and a full audit trail.
          </p>
          <div className="mt-8 grid grid-cols-2 gap-3 text-xs text-slate-300">
            {[
              'POS & kitchen tickets with live status',
              'Recipe-based stock reservations',
              'Separated approvals & refund control',
              'Dashboards, reports & CSV export',
            ].map((t) => (
              <div key={t} className="flex items-start gap-2 rounded-lg border border-white/10 bg-white/5 p-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-orange-400" />
                <span>{t}</span>
              </div>
            ))}
          </div>
        </div>
        <p className="relative text-[11px] text-slate-500">© {new Date().getFullYear()} Spice Route Hospitality (demo). Built for multi-outlet restaurant groups.</p>
      </div>

      {/* Form panel */}
      <div className="flex items-center justify-center bg-slate-50 px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-600 text-white">
              <ChefHat className="h-5 w-5" />
            </div>
            <div>
              <div className="text-base font-bold text-slate-900">ROMS</div>
              <div className="text-[11px] text-slate-500">Restaurant Operations Management</div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">Sign in to your workspace</h2>
            <p className="mt-1 text-sm text-slate-500">Use your staff email and password.</p>

            <form onSubmit={submit} className="mt-6 space-y-4">
              <ErrorNote error={error} />
              <Field label="Work email" required>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    type="email"
                    autoComplete="username"
                    placeholder="you@restaurant.test"
                    className="pl-9"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </Field>
              <Field label="Password" required>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <Input
                    type="password"
                    autoComplete="current-password"
                    placeholder="••••••••"
                    className="pl-9"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              </Field>
              {needMfa ? (
                <Field label="Authenticator code" required hint="6-digit TOTP code from your authenticator app.">
                  <Input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="123456"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))}
                  />
                </Field>
              ) : null}

              <Button type="submit" size="lg" className="w-full" loading={busy}>
                Sign in
              </Button>
            </form>

            <div className="mt-4 flex items-center justify-between text-xs">
              <Link href="/forgot-password" className="font-medium text-orange-700 hover:text-orange-800 hover:underline">
                Forgot password?
              </Link>
              <button type="button" onClick={() => setShowDemo((v) => !v)} className="font-medium text-slate-500 hover:text-slate-800">
                {showDemo ? 'Hide demo accounts' : 'Demo accounts'}
              </button>
            </div>

            {showDemo ? (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="mb-2 text-[11px] text-slate-500">
                  Seeded demo logins (password <code className="rounded bg-white px-1 py-0.5 font-mono text-[10px] text-slate-700">Password@123</code>). Click to fill.
                </p>
                <div className="grid max-h-56 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
                  {demo.map((a) => (
                    <button
                      key={a.email}
                      type="button"
                      onClick={() => {
                        setEmail(a.email);
                        setPassword('Password@123');
                        setNeedMfa(false);
                        setError(null);
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left transition-colors hover:border-orange-300 hover:bg-orange-50"
                    >
                      <div className="truncate text-[11px] font-semibold text-slate-800">{ROLE_LABELS[a.role] ?? a.role}</div>
                      <div className="truncate font-mono text-[10px] text-slate-500">{a.email}</div>
                    </button>
                  ))}
                  {demo.length === 0 ? <p className="text-[11px] text-slate-400">Demo accounts are listed in the project README.</p> : null}
                </div>
              </div>
            ) : null}
          </div>

          <p className="mt-4 text-center text-[11px] text-slate-400">
            Access is role-based and scoped to your assigned outlets. Contact your administrator if you need access.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
