'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ChefHat, MailCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { Button, ErrorNote, Field, Input } from '@/components/ui';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<{ message?: string; devResetToken?: string; devResetUrl?: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim()) {
      setError(new Error('Enter your work email address.'));
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<{ message?: string; devResetToken?: string; devResetUrl?: string }>(
        '/auth/forgot-password',
        { email: email.trim() },
        { noOutlet: true, silent401: true },
      );
      setResult(res ?? {});
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-orange-600 text-white">
            <ChefHat className="h-5 w-5" />
          </div>
          <div className="text-base font-bold text-slate-900">ROMS</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <h1 className="text-xl font-bold tracking-tight text-slate-900">Reset your password</h1>
          <p className="mt-1 text-sm text-slate-500">Enter your work email and we will issue a one-time reset link.</p>

          {result ? (
            <div className="mt-5 space-y-3">
              <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-800">
                <MailCheck className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">{result.message ?? 'If that email belongs to an active account, a reset link has been created.'}</p>
                  <p className="mt-1 text-emerald-700">Check your inbox for the reset link. It expires shortly and can be used once.</p>
                </div>
              </div>
              {result.devResetUrl || result.devResetToken ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <p className="font-semibold">Development mode — email delivery is not configured.</p>
                  <p className="mt-1">Use this one-time link:</p>
                  <Link
                    href={result.devResetUrl ?? `/reset-password?token=${result.devResetToken}`}
                    className="mt-1.5 block break-all font-mono text-[11px] text-orange-700 underline"
                  >
                    {result.devResetUrl ?? `/reset-password?token=${result.devResetToken}`}
                  </Link>
                </div>
              ) : null}
              <Button variant="outline" className="w-full" onClick={() => setResult(null)}>
                Send another link
              </Button>
            </div>
          ) : (
            <form onSubmit={submit} className="mt-5 space-y-4">
              <ErrorNote error={error} />
              <Field label="Work email" required>
                <Input type="email" autoComplete="username" placeholder="you@restaurant.test" value={email} onChange={(e) => setEmail(e.target.value)} />
              </Field>
              <Button type="submit" size="lg" className="w-full" loading={busy}>
                Send reset link
              </Button>
            </form>
          )}

          <div className="mt-5 text-center">
            <Link href="/login" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to sign in
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
