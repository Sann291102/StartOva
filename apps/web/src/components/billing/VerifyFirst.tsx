'use client';

import { useState } from 'react';
import { buttonClasses } from '@startova/ui';
import { api } from '@/lib/api';

/** Shown instead of billing when the account's email is not verified yet. */
export function VerifyFirst({ email }: { email: string }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [dev, setDev] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="rounded-xl border border-amber/40 bg-amber-bg p-4" role="alert">
      <p className="text-sm font-semibold text-amber">Verify your email to use billing</p>
      <p className="mt-1 text-sm text-muted">
        We sent a link to {email || 'your email address'}. Open it to unlock checkout and saved cards.
      </p>
      <button
        disabled={busy}
        className={buttonClasses({ size: 'sm', variant: 'outline', className: 'mt-3' })}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await api('/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email }) });
            setDev(r.devVerifyUrl ?? null);
            setMsg('The newest email from us has the link that works. You can ask for another after a minute.');
          } catch (e) {
            setMsg(e instanceof Error ? e.message : 'Could not send a new link.');
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? 'Sending…' : 'Send a new link'}
      </button>
      {msg && <p className="mt-2 text-xs text-muted">{msg}</p>}
      {dev && (
        <a href={new URL(dev).pathname + new URL(dev).search} className="mt-2 block text-xs font-semibold text-amber underline">
          No mail provider configured: open the verification link
        </a>
      )}
    </div>
  );
}
