'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button, Field, TextInput } from '@startova/ui';
import { api } from '@/lib/api';
import { authErrorMessage } from '@/lib/auth-error';
import { PublicBox, PublicFrame, PublicNote } from '@/components/public/PublicFrame';
import { useEarlyTyping } from '@/components/public/useEarlyTyping';

/**
 * Reset by a code from the email. The page never says whether an address has an
 * account: the answer and the next step are the same for both.
 */
export default function ResetPage() {
  const router = useRouter();
  const [asked, setAsked] = useState(false);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { form, ready } = useEarlyTyping<'email'>((typed) => setEmail(typed.email ?? ''));

  async function send(path: string, body: object, then: (answer: { devCode?: string }) => void) {
    setError('');
    setBusy(true);
    try {
      then(await api(path, { method: 'POST', body: JSON.stringify(body) }));
    } catch (err) {
      setError(authErrorMessage(err, 'signup'));
    } finally {
      setBusy(false);
    }
  }
  function request(e: FormEvent) {
    e.preventDefault();
    // `devCode` comes only from a developer's machine without a mail provider.
    void send('/auth/password/forgot', { email }, (r) => { setCode(r.devCode ?? ''); setAsked(true); });
  }
  function save(e: FormEvent) {
    e.preventDefault();
    if (password !== again) return setError('The two passwords do not match.');
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return setError('Use at least 8 characters, including a letter and a number.');
    void send('/auth/password/reset', { email, code, newPassword: password }, () => router.push('/login?reset=1'));
  }

  return (
    <PublicFrame>
      {asked ? (
        <PublicBox title="Choose a new password">
          <p role="status">If {email} has an account, a 6-digit code arrives within a few minutes.</p>
          {error && <PublicNote>{error}</PublicNote>}
          <form onSubmit={save} noValidate className="flex flex-col gap-3.5">
            <Field label="Code from the email">{(c) => <TextInput {...c} inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6-digit code" />}</Field>
            <Field label="New password">{(c) => <TextInput {...c} type="password" maxLength={128} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
            <Field label="New password again">{(c) => <TextInput {...c} type="password" maxLength={128} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />}</Field>
            <Button type="submit" disabled={busy || code.length !== 6}>{busy ? 'Saving…' : 'Save password'}</Button>
          </form>
          <p className="text-[12px] text-muted">It signs out every device.</p>
          <button type="button" onClick={() => { setAsked(false); setError(''); }} className="self-start rounded-tag py-1 text-[12px] text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">Use another address or ask for a new code</button>
        </PublicBox>
      ) : (
        <PublicBox title="Reset your password">
          {error && <PublicNote>{error}</PublicNote>}
          <form ref={form} onSubmit={request} className="flex flex-col gap-3.5">
            <Field label="Email address">{(c) => <TextInput {...c} data-field="email" type="email" required maxLength={254} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />}</Field>
            <Button type="submit" disabled={busy || !ready}>{busy ? 'Sending…' : 'Send reset code'}</Button>
          </form>
          <p className="text-[12px] text-muted">If the address has an account, a code arrives within a few minutes.</p>
          <Link href="/login" className="self-start py-1 text-[12px] text-accent hover:underline">Back to log in</Link>
        </PublicBox>
      )}
    </PublicFrame>
  );
}
