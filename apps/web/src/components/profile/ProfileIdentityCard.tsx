'use client';

import { useEffect, useRef, useState } from 'react';
import { Badge, Card, buttonClasses, cn } from '@startova/ui';
import { api } from '@/lib/api';
import { useSessionStore } from '@/lib/store/sessionStore';
import { updateBillingProfile } from '@/lib/payments';
import {
  deleteAvatar,
  fetchAvatarDataUrl,
  preparePicture,
  updateName,
  uploadAvatar,
  type AccountOverview,
} from '@/lib/account';

/**
 * Profile → identity: picture, name, email, account status, account id and
 * the date the account was created. Everything is read from
 * `GET /account/overview`; the name and picture are the only things edited
 * here (passwords and sessions are Settings → Security).
 */
export function ProfileIdentityCard({ identity, onChanged }: { identity: AccountOverview['identity']; onChanged: () => Promise<void> }) {
  const [avatar, setAvatar] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [firstName, setFirstName] = useState(identity.firstName ?? '');
  const [lastName, setLastName] = useState(identity.lastName ?? '');
  const [state, setState] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    if (!identity.avatarUpdatedAt) {
      setAvatar(null);
      return;
    }
    void fetchAvatarDataUrl().then((url) => {
      if (live) setAvatar(url);
    });
    return () => {
      live = false;
    };
  }, [identity.avatarUpdatedAt]);

  const fullName = [identity.firstName, identity.lastName].filter(Boolean).join(' ');
  const initialsText = (fullName || identity.email)
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

  async function run(fn: () => Promise<void>, ok: string) {
    setBusy(true);
    setState(null);
    try {
      await fn();
      setState({ ok: true, text: ok });
    } catch (e) {
      setState({ ok: false, text: e instanceof Error ? e.message : 'Something went wrong.' });
    } finally {
      setBusy(false);
    }
  }

  async function onPick(file: File | undefined) {
    if (!file) return;
    await run(async () => {
      const { mime, data } = await preparePicture(file);
      await uploadAvatar(mime, data);
      await onChanged();
    }, 'Picture updated.');
    if (fileInput.current) fileInput.current.value = '';
  }

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    await run(async () => {
      // A verified account's name is also its billing name, so it goes through
      // the billing profile route, which keeps the payment provider in step.
      if (identity.emailVerified) await updateBillingProfile({ firstName, lastName });
      else await updateName(firstName, lastName);
      // The shared session's copy of the name, refreshed without init(), which
      // would pass through 'loading' and unmount this page.
      const [, user] = await Promise.all([onChanged(), api('/auth/me')]);
      useSessionStore.setState({ user });
      setEditing(false);
    }, 'Name saved.');
  }

  const field =
    'mt-1 w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';

  return (
    <Card id="identity" className="scroll-mt-20" data-testid="profile-identity">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <div className="flex shrink-0 flex-col items-center gap-2">
          {avatar ? (
            // A data: URL of a PNG/JPEG/WebP the server checked by its bytes.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatar} alt="Your profile picture" className="h-20 w-20 rounded-full border border-border object-cover" data-testid="profile-avatar" />
          ) : (
            <span
              aria-label="No profile picture"
              className="flex h-20 w-20 items-center justify-center rounded-full bg-accent text-xl font-bold text-accent-on"
              data-testid="profile-initials"
            >
              {initialsText || '?'}
            </span>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            aria-label="Choose a profile picture"
            data-testid="avatar-input"
            onChange={(e) => void onPick(e.target.files?.[0])}
          />
          <div className="flex gap-1">
            <button type="button" disabled={busy} onClick={() => fileInput.current?.click()} className={buttonClasses({ size: 'sm', variant: 'outline' })}>
              {avatar ? 'Change' : 'Add picture'}
            </button>
            {avatar && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(async () => { await deleteAvatar(); await onChanged(); }, 'Picture removed.')}
                className={buttonClasses({ size: 'sm', variant: 'ghost' })}
              >
                Remove
              </button>
            )}
          </div>
        </div>

        <div className="min-w-0 flex-1">
          {editing ? (
            <form onSubmit={saveName} className="max-w-md space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs text-faint">
                  First name
                  <input required maxLength={60} value={firstName} onChange={(e) => setFirstName(e.target.value)} autoComplete="given-name" className={field} />
                </label>
                <label className="block text-xs text-faint">
                  Last name
                  <input required maxLength={60} value={lastName} onChange={(e) => setLastName(e.target.value)} autoComplete="family-name" className={field} />
                </label>
              </div>
              <div className="flex gap-2">
                <button type="submit" disabled={busy} className={buttonClasses({ size: 'sm' })}>
                  {busy ? 'Saving…' : 'Save name'}
                </button>
                <button type="button" onClick={() => setEditing(false)} className={buttonClasses({ size: 'sm', variant: 'ghost' })}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-xl font-bold text-text" data-testid="profile-name">
                {fullName || 'Add your name'}
              </h2>
              <button type="button" onClick={() => setEditing(true)} className={buttonClasses({ size: 'sm', variant: 'ghost' })}>
                Edit name
              </button>
            </div>
          )}

          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-faint">Email</dt>
              <dd className="flex flex-wrap items-center gap-2 text-text">
                <span className="truncate" data-testid="profile-email">{identity.email}</span>
                <Badge tone={identity.emailVerified ? 'brand' : 'warning'}>{identity.emailVerified ? 'Verified' : 'Not verified'}</Badge>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-faint">Account status</dt>
              <dd className="flex items-center gap-2 text-text" data-testid="profile-status">
                {identity.status === 'locked' ? (
                  <>
                    <Badge tone="warning">Locked</Badge>
                    <span className="text-xs text-muted">
                      after repeated failed sign-ins, until {new Date(identity.lockedUntil!).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                    </span>
                  </>
                ) : (
                  <Badge tone="brand">Active</Badge>
                )}
                <Badge tone="warning" className="px-1.5 py-0 text-[9px]">PAPER</Badge>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-faint">Member since</dt>
              <dd className="text-text" data-testid="profile-created">
                {new Date(identity.createdAt).toLocaleDateString('en-IN', { dateStyle: 'long' })}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-faint">Account ID</dt>
              <dd className="flex items-center gap-2">
                <code className="truncate font-mono text-xs text-muted" data-testid="profile-account-id">{identity.accountId}</code>
                <button
                  type="button"
                  className="text-xs text-accent hover:underline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(identity.accountId).then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    });
                  }}
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-[11px] text-faint">Quote the account ID when you contact support. Your email is your sign-in and cannot be changed here.</p>
          {state && (
            <p role={state.ok ? 'status' : 'alert'} className={cn('mt-2 text-xs font-semibold', state.ok ? 'text-up' : 'text-down')}>
              {state.text}
            </p>
          )}
        </div>
      </div>
    </Card>
  );
}
