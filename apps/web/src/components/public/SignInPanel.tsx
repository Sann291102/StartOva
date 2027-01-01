'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button, Field, TextInput, buttonClasses, cn } from '@startova/ui';
import { API_URL, api, setSession } from '@/lib/api';
import { authErrorMessage } from '@/lib/auth-error';
import type { AuthMode } from '@/lib/auth-mode';
import { nextPath } from '@/lib/next-path';
import { readLocalPersonaName } from '@/lib/assistant/persona';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useSettingsStore } from '@/lib/store/settingsStore';
import { PublicNote } from './PublicFrame';
import { useEarlyTyping } from './useEarlyTyping';

type Way = 'email' | 'google' | 'phone';
type Methods = { password: boolean; google: boolean; phone: boolean };

const wide = 'w-full !min-h-[44px]';
const input = '!min-h-[44px] !bg-bg';
const quiet = 'min-h-[32px] rounded-tag text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]';

/**
 * The one sign-in panel: on /login, on /signup and at the end of the landing
 * page, so all three say the same. A way in that the server does not have
 * (`GET /auth/methods`) says so in place of its button. What was typed stays when
 * something goes wrong.
 */
export function SignInPanel({ mode, onModeChange }: { mode: AuthMode; onModeChange: (mode: AuthMode) => void }) {
  const router = useRouter();
  const [way, setWay] = useState<Way>('email');
  const [methods, setMethods] = useState<Methods | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [person, setPerson] = useState({ email: '', password: '', firstName: '', lastName: '', confirmPassword: '' });
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [phone, setPhone] = useState('+91');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [totpChallenge, setTotpChallenge] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const signup = mode === 'signup';
  const { form, ready } = useEarlyTyping<keyof typeof person>((typed) => setPerson((p) => ({ ...p, ...typed })));

  useEffect(() => {
    let gone = false;
    // If nobody answers, every way stays open and the fault shows when one is used.
    api('/auth/methods').then((m: Methods) => !gone && setMethods(m)).catch(() => undefined);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const challenge = hash.get('totp');
    if (challenge) {
      setTotpChallenge(challenge);
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    return () => { gone = true; };
  }, []);

  type Signed = { accessToken?: string; sessionId?: string; needsTotp?: boolean; challenge?: string };
  async function afterFirst(s: Signed) {
    if (s.needsTotp && s.challenge) { setTotpChallenge(s.challenge); return; }
    if (!s.accessToken || !s.sessionId) throw new Error('Sign-in did not finish.');
    await enter(s.accessToken, s.sessionId);
  }

  const type = (key: keyof typeof person) => ({ 'data-field': key, value: person[key], onChange: (e: { target: { value: string } }) => setPerson((p) => ({ ...p, [key]: e.target.value })) });
  const choose = (next: Way) => { setWay(next); setError(''); };
  const flip = () => { setError(''); onModeChange(signup ? 'login' : 'signup'); };

  /** The page they were on their way to, else the start page they chose in Settings. */
  async function enter(accessToken: string, sessionId: string) {
    setSession(accessToken, sessionId);
    await useSessionStore.getState().init();
    const wanted = nextPath(window.location.search);
    if (wanted) return router.push(wanted);
    await useSettingsStore.getState().hydrate();
    router.push(useSettingsStore.getState().prefs.general.landingRoute || '/dashboard');
  }

  async function attempt(context: AuthMode | 'phone', act: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await act();
    } catch (err) {
      setError(authErrorMessage(err, context));
    } finally {
      setBusy(false);
    }
  }
  const post = (path: string, body: object) => api(path, { method: 'POST', body: JSON.stringify(body) });

  function submitEmail(e: FormEvent) {
    e.preventDefault();
    const { email, password, firstName, lastName, confirmPassword } = person;
    if (!signup) return void attempt('login', async () => { await afterFirst(await post('/auth/login', { email, password }) as Signed); });
    if (password !== confirmPassword) return setError('The two passwords do not match.');
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) return setError('Use at least 8 characters, including a letter and a number.');
    if (!acceptTerms) return setError('Please accept the Terms of Service and Privacy Policy to continue.');
    void attempt('signup', async () => {
      const aiPersonaName = readLocalPersonaName();
      const s = await post('/auth/signup', { email, password, confirmPassword, firstName, lastName, acceptTerms, ...(aiPersonaName ? { aiPersonaName } : {}) });
      setSession(s.accessToken, s.sessionId);
      await useSessionStore.getState().init();
      // Never in the address: that would end up in history and logs.
      try {
        sessionStorage.setItem('tw_verify_pending', JSON.stringify({ email, devVerifyUrl: s.devVerifyUrl ?? null }));
      } catch { /* storage blocked: the next page asks for the address instead */ }
      router.push('/verify-email?sent=1');
    });
  }
  function sendCode(e: FormEvent) {
    e.preventDefault();
    void attempt('phone', async () => { const r = await post('/auth/phone/request', { phone }); setSent(true); setDevCode(r.devCode ?? null); });
  }
  function verifyCode(e: FormEvent) {
    e.preventDefault();
    void attempt('phone', async () => { await afterFirst(await post('/auth/phone/verify', { phone, code }) as Signed); });
  }

  const ways = [['email', 'Email'], ['google', 'Google'], ['phone', 'Phone']] as const;

  return (
    <div className="flex flex-col gap-[18px]">
      {!totpChallenge && <div role="group" aria-label="Sign-in method" className="flex w-full overflow-hidden rounded-control border border-border2">
        {ways.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={way === id} onClick={() => choose(id)} className={cn('min-h-[42px] flex-1 border-r border-border2 text-center text-[13px] last:border-r-0 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent', way === id ? 'bg-accent-bg font-semibold text-accent' : 'hover:bg-hover')}>{label}</button>
        ))}
      </div>}
      {error && <PublicNote>{error}</PublicNote>}

      {totpChallenge && (
        <form onSubmit={(e) => { e.preventDefault(); void attempt('login', async () => { const s = await post('/auth/totp/challenge', { challenge: totpChallenge, code: totpCode }) as Signed; await afterFirst(s); }); }} className="flex flex-col gap-3.5">
          <Field label="Code from your authenticator app" hint="A recovery code also works, once.">
            {(c) => <TextInput {...c} inputMode="numeric" required autoComplete="one-time-code" autoFocus value={totpCode} onChange={(e) => setTotpCode(e.target.value.replace(/\s/g, ''))} className={input} />}
          </Field>
          <Button type="submit" disabled={busy || totpCode.length < 6} className={wide}>{busy ? 'Checking…' : 'Continue'}</Button>
          <button type="button" onClick={() => { setTotpChallenge(null); setTotpCode(''); setError(''); }} className={quiet}>Start again</button>
        </form>
      )}

      {!totpChallenge && way === 'email' && (
        <form ref={form} onSubmit={submitEmail} noValidate={signup} className="flex flex-col gap-3.5">
          {signup && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="First name">{(c) => <TextInput {...c} {...type('firstName')} required maxLength={60} autoComplete="given-name" className={input} />}</Field>
              <Field label="Last name">{(c) => <TextInput {...c} {...type('lastName')} required maxLength={60} autoComplete="family-name" className={input} />}</Field>
            </div>
          )}
          <Field label="Email address">{(c) => <TextInput {...c} {...type('email')} type="email" required maxLength={254} autoComplete="email" placeholder="you@example.com" className={input} />}</Field>
          <Field label="Password">{(c) => <TextInput {...c} {...type('password')} type="password" required maxLength={128} autoComplete={signup ? 'new-password' : 'current-password'} placeholder={signup ? 'At least 8 characters, a letter and a number' : 'Your password'} className={input} />}</Field>
          {signup && (
            <>
              <Field label="Confirm password">{(c) => <TextInput {...c} {...type('confirmPassword')} type="password" required maxLength={128} autoComplete="new-password" placeholder="Type it again" className={input} />}</Field>
              <label className="flex items-start gap-2.5 text-[13px]">
                <input type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.target.checked)} className="h-5 w-5 flex-none accent-[var(--fill)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" />
                <span>I agree to the <Link href="/legal/terms" target="_blank" className="text-accent hover:underline">Terms of Service</Link> and <Link href="/legal/privacy" target="_blank" className="text-accent hover:underline">Privacy Policy</Link>.</span>
              </label>
            </>
          )}
          <Button type="submit" disabled={busy || !ready} className={wide}>{signup ? (busy ? 'Creating account…' : 'Create account') : busy ? 'Signing in…' : 'Sign in'}</Button>
          <div className="flex flex-wrap justify-between gap-3">
            <button type="button" onClick={flip} className={quiet}>{signup ? 'Already have an account?' : 'Need an account?'}</button>
            {!signup && <Link href="/reset" className={cn(quiet, 'inline-flex items-center')}>Forgot password?</Link>}
          </div>
        </form>
      )}

      {!totpChallenge && way === 'google' && methods?.google === false && <PublicNote>Google sign-in is not available here yet. Please use email or phone.</PublicNote>}
      {!totpChallenge && way === 'google' && methods?.google !== false && (
        <div className="flex flex-col gap-3.5">
          {/* A whole-page visit, not a request: Google has to own the tab. */}
          <a href={`${API_URL}/auth/google`} className={buttonClasses({ variant: 'outline', className: wide })}>
            <svg width={18} height={18} viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 10.2v3.9h5.5c-.24 1.4-1.7 4.1-5.5 4.1a6.2 6.2 0 1 1 0-12.4c1.8 0 3 .8 3.7 1.4l2.5-2.4A9.6 9.6 0 0 0 12 2a10 10 0 1 0 0 20c5.8 0 9.6-4 9.6-9.8 0-.7-.1-1.2-.2-1.7H12Z" className="text-[var(--google)]" /></svg>
            Continue with Google
          </a>
          <p className="text-[13px] text-muted">We never post on your behalf or read your inbox.</p>
        </div>
      )}

      {!totpChallenge && way === 'phone' && !sent && (
        <form onSubmit={sendCode} className="flex flex-col gap-3.5">
          <Field label="Mobile number" hint="Start with the country code.">{(c) => <TextInput {...c} type="tel" required autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d+]/g, ''))} placeholder="+919876543210" className={input} />}</Field>
          <Button type="submit" disabled={busy} className={wide}>{busy ? 'Sending…' : 'Send code'}</Button>
          <p className="text-[13px] text-muted">A new number creates an account. A number you have used before signs you in.</p>
        </form>
      )}
      {!totpChallenge && way === 'phone' && sent && (
        <form onSubmit={verifyCode} className="flex flex-col gap-3.5">
          <Field label={`Code sent to ${phone}`} hint="It works for 10 minutes. You can ask for another after one minute.">
            {(c) => <TextInput {...c} inputMode="numeric" required pattern="\d{6}" maxLength={6} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} placeholder="6-digit code" className="!min-h-[52px] !bg-bg !text-[22px] tracking-[.3em]" />}
          </Field>
          {/* Only on a developer's machine without an SMS provider; the server never sends it in production. */}
          {devCode && <p className="text-[13px] text-muted">No SMS provider is set on this machine. The code is <b className="text-text">{devCode}</b></p>}
          <Button type="submit" disabled={busy} className={wide}>{busy ? 'Verifying…' : 'Verify and continue'}</Button>
          <button type="button" onClick={() => { setSent(false); setCode(''); setDevCode(null); setError(''); }} className={cn(quiet, 'self-start')}>Use a different number</button>
        </form>
      )}
    </div>
  );
}
