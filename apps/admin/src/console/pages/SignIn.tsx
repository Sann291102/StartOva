'use client';

import { useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, Field, StartOvaLogo, Tag, TextInput } from '@startova/ui';

/** When somebody last worked here, for the lock that closes by itself. */
export const USED = 'startova-admin-used';

/** Only a page of the console itself, whatever the address says. */
export function safeWay(from: string | null): string {
  return from && /^\/(?![/\\])/.test(from) && !from.startsWith('/login') && !from.startsWith('/locked') ? from : '/';
}

/** The door of the console (boards "Admin-Login" and "Admin-Signed-Out"). `lockedBy` is who locked it, and only they can open it here. */
export function SignIn({ lockedBy }: { lockedBy?: string }) {
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(lockedBy ? '/api/auth/unlock' : '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(lockedBy ? { password } : { email, password }) });
      if (res.ok) { try { localStorage.setItem(USED, String(Date.now())); } catch { /* the console starts to count anew */ } }
      if (res.ok) return window.location.assign(safeWay(params.get('from')));
      const answer = (await res.json().catch(() => ({}))) as { message?: string };
      setError(res.status === 401 && !lockedBy ? 'This address and password do not open the console.' : (answer.message ?? 'It did not work. Try again.'));
    } catch {
      setError('The console cannot be reached right now.');
    }
    setBusy(false);
  }
  const other = async () => { await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null); window.location.assign('/login'); };
  return (
    <main className="grid min-h-dvh place-items-center bg-bg p-4 text-[14px] text-text">
      <form onSubmit={(e) => void submit(e)} className="flex w-full max-w-[400px] flex-col gap-3.5">
        <div className="flex items-center gap-3"><StartOvaLogo height={34} /><Tag tone="accent">Admin</Tag></div>
        <h1 className="text-[20px] font-bold">{lockedBy ? 'Console locked' : 'Operator sign in'}</h1>
        {lockedBy ? <p>{lockedBy}, your place is kept. Enter your password to go on.</p> : <Field label="Email address">{(c) => <TextInput {...c} type="email" required autoFocus autoComplete="username" placeholder="you@example.com" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>}
        <Field label="Password">{(c) => <TextInput {...c} type="password" required autoFocus={!!lockedBy} autoComplete="current-password" maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        {error && <p role="alert" className="text-down-text">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? 'One moment…' : lockedBy ? 'Unlock' : 'Sign in'}</Button>
        {lockedBy ? <button type="button" onClick={() => void other()} className="self-start text-[12px] text-accent hover:underline">Sign in as somebody else</button> : <p className="text-[12px] text-muted">For operators only. Every sign-in, including a failed one, is recorded. After five wrong passwords the account waits 15 minutes.</p>}
      </form>
    </main>
  );
}
