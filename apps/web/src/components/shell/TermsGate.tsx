'use client';

import { useState } from 'react';
import Link from 'next/link';
import { StartOvaLogo, buttonClasses, cn } from '@startova/ui';
import { useSessionStore } from '@/lib/store/sessionStore';

/**
 * Asked once of a person who joined with Google or a phone number, before the
 * workspace opens. The e-mail form asks the same in its own checkbox.
 *
 * The page behind is covered, not dimmed: nothing of the app is offered before
 * the answer. Both documents open in a new tab so the answer is not lost.
 */
export function TermsGate() {
  const needed = useSessionStore((s) => s.status === 'authenticated' && s.user?.termsAccepted === false);
  const acceptTerms = useSessionStore((s) => s.acceptTerms);
  const logout = useSessionStore((s) => s.logout);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!needed) return null;

  async function accept() {
    setBusy(true);
    setFailed(false);
    try {
      await acceptTerms();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const link = 'font-semibold text-accent underline underline-offset-2';
  return (
    <div className="fixed inset-0 z-[130] flex items-center justify-center overflow-y-auto bg-bg p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="terms-gate-title" className="w-full max-w-md rounded-card border border-border bg-card p-6 shadow-card">
        <StartOvaLogo height={24} />
        <h2 id="terms-gate-title" className="mt-5 text-lg font-bold text-text">Before you start</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          StartOva is for market research, learning and paper trading. Your orders are simulated: none reaches a broker and no
          real money is used. Nothing on StartOva is investment advice.
        </p>
        <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-text">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-1 size-4 shrink-0 accent-accent" />
          <span>
            I have read and accept the{' '}
            <Link href="/legal/terms" target="_blank" rel="noopener" className={link}>Terms of Service</Link> and the{' '}
            <Link href="/legal/privacy" target="_blank" rel="noopener" className={link}>Privacy Policy</Link>.
          </span>
        </label>
        {failed && (
          <p role="alert" className="mt-4 rounded-lg bg-amber-bg px-3 py-2 text-xs text-amber">
            Your answer could not be saved. Check your connection and try again.
          </p>
        )}
        <button type="button" onClick={accept} disabled={!checked || busy} className={cn(buttonClasses({ variant: 'primary', size: 'md' }), 'mt-5 w-full disabled:opacity-40')}>
          {busy ? 'Saving…' : 'Accept and continue'}
        </button>
        <button type="button" onClick={() => void logout().then(() => window.location.assign('/signed-out'))} className="mt-3 min-h-[36px] w-full text-center text-xs font-semibold text-muted hover:text-text">
          Sign out
        </button>
      </div>
    </div>
  );
}
