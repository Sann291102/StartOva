'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Field, SelectInput, UiLink, Unavailable, buttonClasses, cn } from '@startova/ui';
import type { PreferenceKey } from '@/lib/settings/preferences';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useSettingsStore } from '@/lib/store/settingsStore';

export const SETTINGS = [
  { href: '/settings', label: 'Overview', about: '' },
  { href: '/settings/account', label: 'Security', about: 'Password, signed-in devices' },
  { href: '/settings/preferences', label: 'Preferences', about: 'Number and date formats, first page, table rows' },
  { href: '/settings/appearance', label: 'Appearance', about: 'Theme, candle and dot colours' },
  { href: '/settings/trading', label: 'Trading', about: 'What the ticket opens with, and confirmations' },
  { href: '/settings/notifications', label: 'Notifications', about: 'What reaches you and how' },
  { href: '/settings/privacy', label: 'Privacy', about: 'What is stored, export, delete' },
  { href: '/settings/integrations', label: 'Integrations', about: 'Broker, Google and phone' },
  { href: '/settings/how-to-use', label: 'How to use', about: 'What each page does' },
  { href: '/settings/help', label: 'Help', about: 'How to reach us' },
  { href: '/settings/legal', label: 'Legal', about: 'The documents' },
  { href: '/settings/about', label: 'About', about: 'Version and licences' },
] as const;

/** The list at the left; on a phone a line that scrolls. */
export function SettingsMenu() {
  const path = usePathname();
  const open = SETTINGS.filter((s) => path === s.href || (s.href !== '/settings' && path.startsWith(`${s.href}/`)))[0]?.href;
  return (
    <nav aria-label="Settings" className="flex shrink-0 flex-col gap-0.5 max-[1000px]:-mx-1 max-[1000px]:flex-row max-[1000px]:overflow-x-auto min-[1001px]:w-[180px]">
      {SETTINGS.map((s) => (
        <UiLink key={s.href} href={s.href} current={s.href === open} className={cn('whitespace-nowrap rounded-control px-2.5 py-[6px] text-[14px] max-[760px]:py-3', s.href === open ? 'bg-accent-bg font-semibold text-accent' : 'text-text hover:bg-hover')}>{s.label}</UiLink>
      ))}
    </nav>
  );
}

/** One page of the settings. `needs` says what a signed-out visitor would sign in for. */
export function SettingsPage({ title, lead, needs, children }: { title: string; lead: string; needs?: string; children: ReactNode }) {
  const status = useSessionStore((s) => s.status);
  const path = usePathname();
  return (
    <div className="flex max-w-[940px] flex-col gap-5 text-[14px] text-text">
      <header>
        <h2 className="text-[20px] font-bold leading-7">{title}</h2>
        <p className="text-muted">{lead}</p>
      </header>
      {needs && status === 'unauthenticated'
        ? <div><p className="pb-3">Sign in to {needs}. Settings belong to your account, not to this browser.</p><UiLink href={`/login?next=${encodeURIComponent(path)}`} className={buttonClasses()}>Sign in</UiLink></div>
        : children}
    </div>
  );
}

/**
 * The choices of one part, and whether they are shut. Until the account has answered they are
 * only the defaults: a choice made then would be put back, and saved over the rest.
 */
export function useChoices<K extends PreferenceKey>(part: K) {
  const p = useSettingsStore((s) => s.prefs[part]);
  const update = useSettingsStore((s) => s.update);
  const busy = useSettingsStore((s) => !s.loaded || s.saveState[part] === 'saving');
  return { p, update, busy };
}

/** Why the choices of a page stay shut when the account did not answer, and the way to ask again. */
export function Unread() {
  const failed = useSettingsStore((s) => s.failed);
  const loading = useSettingsStore((s) => s.loading);
  const hydrate = useSettingsStore((s) => s.hydrate);
  if (!failed) return null;
  return <Unavailable reason="Your choices could not be read right now, so they cannot be changed. Nothing is lost." onRetry={() => void hydrate()} busy={loading} />;
}

/** Whether the last choice of this part reached the account. Only the server's answer says "Saved". */
export function Saved({ part }: { part: PreferenceKey }) {
  const state = useSettingsStore((s) => s.saveState[part]);
  const error = useSettingsStore((s) => s.saveError[part]);
  return (
    <span role={state === 'error' ? 'alert' : 'status'} className={cn('text-[12px]', state === 'error' ? 'text-down-text' : 'text-muted')}>
      {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved to your account' : state === 'error' ? (error ?? 'It could not be saved.') : ''}
    </span>
  );
}

export function Choice<T extends string>({ label, hint, value, options, onChange, disabled }: { label: string; hint?: string; value: T; options: ReadonlyArray<{ value: T; label: string }>; onChange: (v: T) => void; disabled?: boolean }) {
  return <Field label={label} hint={hint}>{(c) => <SelectInput {...c} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</SelectInput>}</Field>;
}
export const choices = 'grid gap-x-[18px] gap-y-4 min-[620px]:grid-cols-2 min-[1200px]:grid-cols-3';

/** A line with a name, what it is, and something at the right. */
export function Line({ title, text, children }: { title: string; text: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-[52px] items-center gap-4 border-b border-border py-2.5">
      <span className="min-w-0 flex-1"><b className="block font-semibold">{title}</b><span className="text-[12px] text-muted">{text}</span></span>
      {children}
    </div>
  );
}
