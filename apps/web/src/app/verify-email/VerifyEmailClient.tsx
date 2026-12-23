'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Button, Field, TextInput, buttonClasses } from '@startova/ui';
import { ApiError, api, getToken } from '@/lib/api';
import { useSessionStore } from '@/lib/store/sessionStore';
import { PublicBox, PublicFrame } from '@/components/public/PublicFrame';

type State =
  | { kind: 'verifying' }
  | { kind: 'verified' }
  | { kind: 'already' }
  | { kind: 'expired' }
  | { kind: 'invalid'; message: string }
  | { kind: 'pending' };

/**
 * `/verify-email`. Public on purpose: the link is often opened on a different
 * device or browser from the one that registered, with no session.
 *
 *  · `?token=` → redeem it. Verified, already verified, expired and invalid
 *    each get their own clear message; expired and invalid offer a resend.
 *  · `?sent=1` → the "check your inbox" step right after registration. The
 *    address (and, only when the server has no mail provider, the dev link)
 *    is handed over in sessionStorage, never in the URL.
 */
function readPending(): { email: string; devVerifyUrl: string | null } {
  if (typeof window === 'undefined') return { email: '', devVerifyUrl: null };
  try {
    const raw = sessionStorage.getItem('tw_verify_pending');
    const v = raw ? (JSON.parse(raw) as { email?: string; devVerifyUrl?: string | null }) : {};
    return { email: v.email ?? '', devVerifyUrl: v.devVerifyUrl ?? null };
  } catch {
    return { email: '', devVerifyUrl: null };
  }
}

export function VerifyEmailClient() {
  const params = useSearchParams();
  const token = params.get('token');
  // Read after mount: sessionStorage does not exist during server rendering,
  // and reading it in the first render would make the two disagree.
  const [{ email: initialEmail, devVerifyUrl: devUrl }, setPending] = useState<{ email: string; devVerifyUrl: string | null }>({
    email: '',
    devVerifyUrl: null,
  });
  const [state, setState] = useState<State>(token ? { kind: 'verifying' } : { kind: 'pending' });
  const [email, setEmail] = useState('');
  const [resendMsg, setResendMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [resendDev, setResendDev] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ran = useRef(false);

  useEffect(() => {
    const p = readPending();
    setPending(p);
    if (p.email) setEmail((cur) => cur || p.email);
  }, []);

  useEffect(() => {
    if (!token || ran.current) return;
    ran.current = true; // React strict mode runs effects twice in dev; the token is single-use.
    (async () => {
      try {
        const res = await api('/auth/verify-email', { method: 'POST', body: JSON.stringify({ token }) });
        setEmail(res.email ?? '');
        setState(res.status === 'already_verified' ? { kind: 'already' } : { kind: 'verified' });
        try {
          sessionStorage.removeItem('tw_verify_pending');
        } catch {
          /* ignore */
        }
        if (getToken()) await useSessionStore.getState().init();
      } catch (err) {
        if (err instanceof ApiError && err.status === 410) setState({ kind: 'expired' });
        else setState({ kind: 'invalid', message: err instanceof Error ? err.message : 'This link is not valid.' });
      }
    })();
  }, [token]);

  async function resend(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setResendMsg(null);
    try {
      const res = await api('/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email }) });
      setResendDev(res.devVerifyUrl ?? null);
      setResendMsg({ ok: true, text: 'If that address has an account waiting for verification, the newest email from us has the link that works. You can ask for another after a minute.' });
    } catch (err) {
      setResendMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not send a new link. Try again shortly.' });
    } finally {
      setBusy(false);
    }
  }

  const resendForm = (label: string) => (
    <form onSubmit={resend} className="flex flex-col gap-3.5" aria-label="Send a new verification link">
      {!initialEmail && <Field label="Email address">{(c) => <TextInput {...c} type="email" required maxLength={254} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />}</Field>}
      <Button type="submit" variant={state.kind === 'pending' ? 'outline' : 'primary'} disabled={busy || !email}>{busy ? 'Sending…' : label}</Button>
      {resendMsg && <p role="status" className={resendMsg.ok ? 'text-[13px] text-up-text' : 'text-[13px] text-down-text'}>{resendMsg.text}</p>}
      {resendDev && <DevLink url={resendDev} />}
    </form>
  );
  const signedIn = Boolean(getToken());

  return (
    <PublicFrame>
      {state.kind === 'verifying' && <PublicBox title="Verifying your email" role="status"><p>This takes a moment.</p></PublicBox>}

      {(state.kind === 'verified' || state.kind === 'already') && (
        <PublicBox title={state.kind === 'verified' ? 'Email verified' : 'Already verified'} role="status">
          <p>{state.kind === 'verified' ? 'Your paper account is ready.' : 'This address was already confirmed. Nothing else to do.'}</p>
          <Link href={signedIn ? '/dashboard' : '/login'} className={buttonClasses()}>{signedIn ? 'Go to Home' : 'Sign in'}</Link>
        </PublicBox>
      )}

      {state.kind === 'expired' && <PublicBox title="This link has expired" role="alert"><p>Links work for one day.</p>{resendForm('Send a new link')}</PublicBox>}
      {state.kind === 'invalid' && <PublicBox title="This link doesn't work" role="alert"><p>{state.message}</p>{resendForm('Send a new link')}</PublicBox>}

      {state.kind === 'pending' && (
        <PublicBox title="Check your email">
          <p>{initialEmail ? `We sent a link to ${initialEmail}.` : 'We sent you a link.'} Open it to confirm your address. Until then you can look around, but paid plans stay locked.</p>
          {devUrl && <DevLink url={devUrl} />}
          {resendForm('Send again')}
          {signedIn && <Link href="/dashboard" className="self-start py-1 text-accent hover:underline">Look around first</Link>}
        </PublicBox>
      )}
    </PublicFrame>
  );
}

/** Development only: the server returns the link when no mail provider is configured. */
function DevLink({ url }: { url: string }) {
  let href = url;
  try {
    // Keep the browser on this origin even if FRONTEND_URL differs locally.
    const u = new URL(url);
    href = `${u.pathname}${u.search}`;
  } catch {
    /* keep as given */
  }
  return (
    <p className="rounded-control bg-amber-bg px-3 py-2.5 text-[13px] text-amber">
      No mail provider is configured on this server, so the link was logged instead of sent.{' '}
      <a href={href} className="font-semibold underline">
        Open the verification link
      </a>
    </p>
  );
}
