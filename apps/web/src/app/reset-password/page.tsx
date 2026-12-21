'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowLeft, CheckCircle2, ChefHat, KeyRound } from 'lucide-react';
import { api } from '@/lib/api';
import { Button, ErrorNote, Field, Input } from '@/components/ui';

function ResetForm() {
  const router = useRouter();
  const search = useSearchParams();
  const token = search.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!token) {
      setError(new Error('This reset link is missing its token. Request a new link.'));
      return;
    }
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      setError(new Error('Password must be at least 8 characters and include a letter and a number.'));
      return;
    }
    if (password !== confirm) {
      setError(new Error('Passwords do not match.'));
      return;
    }
    setBusy(true);
    try {
      const res = await api.post<{ message?: string }>('/auth/reset-password', { token, newPassword: password }, { noOutlet: true, silent401: true });
      setDone(res?.message ?? 'Your password has been reset. You can now sign in.');
      toast.success('Password reset');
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
          {done ? (
            <div className="text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h1 className="mt-3 text-lg font-bold text-slate-900">Password updated</h1>
              <p className="mt-1 text-sm text-slate-500">{done}</p>
              <Button className="mt-5 w-full" onClick={() => router.push('/login')}>
                <KeyRound className="h-4 w-4" /> Go to sign in
              </Button>
            </div>
          ) : (
            <>
              <h1 className="text-xl font-bold tracking-tight text-slate-900">Choose a new password</h1>
              <p className="mt-1 text-sm text-slate-500">Use at least 8 characters with at least one letter and one number.</p>
              <form onSubmit={submit} className="mt-5 space-y-4">
                <ErrorNote error={error} />
                {!token ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    No reset token was found in this link. Please request a new reset link.
                  </div>
                ) : null}
                <Field label="New password" required>
                  <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
                <Field label="Confirm new password" required>
                  <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
                </Field>
                <Button type="submit" size="lg" className="w-full" loading={busy}>
                  Reset password
                </Button>
              </form>
              <div className="mt-5 text-center">
                <Link href="/forgot-password" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800">
                  <ArrowLeft className="h-3.5 w-3.5" /> Request a new link
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetForm />
    </Suspense>
  );
}
