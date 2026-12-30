'use client';

import { useRef, useState } from 'react';
import { Field, Section, Tag, Toggle, UiLink, cn } from '@startova/ui';
import { ResetBalance } from '@/components/account/ResetBalance';
import { CandlePreview } from '@/components/settings/CandlePreview';
import { DotPreview } from '@/components/settings/DotPreview';
import { api } from '@/lib/api';
import { CANDLE_PAIRS as PAIRS, LANDING_ROUTES, type NotificationCategory, type StageDots, type ThemePreference } from '@/lib/settings/preferences';
import { NARRATION_MODES } from '@/lib/assistant/narration';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { Choice, Line, Saved, SettingsPage, Unread, choices, useChoices } from './parts';

/** Every choice is kept in the account at once; there is no page to save. */

const LEVELS = [{ value: 'beginner', label: 'Beginner' }, { value: 'intermediate', label: 'Intermediate' }, { value: 'advanced', label: 'Advanced' }] as const;
const OPTIONS = [{ value: 'new', label: 'New to options' }, { value: 'basic', label: 'I know the basics' }, { value: 'active', label: 'I practise them' }] as const;

function Level() {
  const user = useSessionStore((s) => s.user);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const busy = useRef(false);
  async function save(change: { experienceLevel?: string; optionsFamiliarity?: string }) {
    if (busy.current) return;
    busy.current = true;
    setState('saving');
    try {
      await api('/auth/me', { method: 'PATCH', body: JSON.stringify(change) });
      useSessionStore.setState({ user: await api('/auth/me') });
      setState('saved');
    } catch {
      setState('failed');
    } finally {
      busy.current = false;
    }
  }
  const words = { idle: '', saving: 'Saving…', saved: 'Saved to your account', failed: 'It could not be saved. Try again.' }[state];
  return (
    <Section title="Learning" actions={<span role={state === 'failed' ? 'alert' : 'status'} className={cn('text-[12px]', state === 'failed' ? 'text-down-text' : 'text-muted')}>{words}</span>}>
      <div className={choices}>
        <Choice label="My learning level" hint="How much is explained." disabled={!user || state === 'saving'} value={(LEVELS.find((l) => l.value === user?.experienceLevel) ?? LEVELS[0]).value} options={LEVELS} onChange={(experienceLevel) => void save({ experienceLevel })} />
        <Choice label="Options" disabled={!user || state === 'saving'} value={(OPTIONS.find((o) => o.value === user?.optionsFamiliarity) ?? OPTIONS[0]).value} options={OPTIONS} onChange={(optionsFamiliarity) => void save({ optionsFamiliarity })} />
      </div>
    </Section>
  );
}

/** How Tara behaves. Kept in this browser, with the layout. She also changes it when told to: "silent mode", "draw at once". */
function Tara() {
  const mode = useWorkspaceStore((s) => s.assistantMode), setMode = useWorkspaceStore((s) => s.setAssistantMode);
  const motion = useWorkspaceStore((s) => s.assistantMotion), setMotion = useWorkspaceStore((s) => s.setAssistantMotion);
  return (
    <Section title="Tara">
      <div className={choices}>
        <Choice label="How much she explains" hint={NARRATION_MODES.find((m) => m.id === mode)?.hint} value={mode} options={NARRATION_MODES.map((m) => ({ value: m.id, label: m.label }))} onChange={setMode} />
        <Toggle label="Show the moving star while she draws" checked={motion} onChange={setMotion} />
      </div>
    </Section>
  );
}

export function Preferences() {
  const { p, update, busy } = useChoices('general');
  return (
    <SettingsPage title="Preferences" lead="How StartOva behaves and what it opens on." needs="set your preferences">
      <Unread />
      <Section title="StartOva" actions={<Saved part="general" />}>
        <div className={choices}>
          <Choice label="First page after sign-in" disabled={busy} value={p.landingRoute} options={LANDING_ROUTES} onChange={(landingRoute) => void update('general', { landingRoute })} />
          <Choice label="Numbers" disabled={busy} value={p.numberFormat} options={[{ value: 'en-IN', label: '1,00,000 (Indian)' }, { value: 'en-US', label: '100,000' }]} onChange={(numberFormat) => void update('general', { numberFormat })} />
          <Choice label="Date" disabled={busy} value={p.dateFormat} options={[{ value: 'dd-mm-yyyy', label: '31-12-2026' }, { value: 'yyyy-mm-dd', label: '2026-12-31' }, { value: 'mm-dd-yyyy', label: '12-31-2026' }]} onChange={(dateFormat) => void update('general', { dateFormat })} />
          <Choice label="Table rows" disabled={busy} value={p.density} options={[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]} onChange={(density) => void update('general', { density })} />
        </div>
      </Section>
      <Level />
      <Tara />
      <p className="text-[12px] text-muted">StartOva speaks English, counts in rupees and shows the time of the exchange, India (IST).</p>
    </SettingsPage>
  );
}

const THEMES: ReadonlyArray<{ value: ThemePreference; name: string; about: string; left: string; right: string }> = [
  { value: 'system', name: 'System', about: 'Follows your device', left: 'dark', right: 'light' }, { value: 'light', name: 'Light', about: 'Always light', left: 'light', right: 'light' },
  { value: 'dark', name: 'Dark', about: 'Always dark', left: 'dark', right: 'dark' }, { value: 'high-contrast', name: 'High contrast', about: 'Easiest to read', left: 'high-contrast', right: 'high-contrast' },
];

const DOTS: ReadonlyArray<{ value: StageDots; label: string }> = [
  { value: 'line', label: 'Same as the line: green and red' }, { value: 'candles', label: 'Same as my candles' }, { value: 'own', label: 'My own colours' }, { value: 'off', label: 'No dots' },
];

export function Appearance() {
  const { p, update, busy } = useChoices('appearance');
  const pair = PAIRS.find((x) => x.up === p.candleUp.toLowerCase() && x.down === p.candleDown.toLowerCase());
  const [own, setOwn] = useState(false);
  const colour = (label: string, key: 'candleUp' | 'candleDown' | 'dotUp' | 'dotDown') => (
    <Field label={label}>{(c) => <input {...c} type="color" defaultValue={p[key]} key={p[key]} onBlur={(e) => { if (e.target.value !== p[key]) void update('appearance', { [key]: e.target.value }); }} className="h-[38px] w-full rounded-control border border-border2 bg-card p-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" />}</Field>
  );
  return (
    <SettingsPage title="Appearance" lead="How StartOva looks and how your charts are painted." needs="keep how StartOva looks">
      <Unread />
      <Section title="Theme" meta="Applies at once" actions={<Saved part="appearance" />}>
        <div role="group" aria-label="Theme" className="grid gap-3 min-[420px]:grid-cols-2 min-[1200px]:grid-cols-4">
          {THEMES.map((t) => (
            <button key={t.value} type="button" aria-pressed={p.theme === t.value} disabled={busy} onClick={() => void update('appearance', { theme: t.value })} className={cn('rounded-card border-2 p-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent', p.theme === t.value ? 'border-accent' : 'border-border2 hover:bg-hover')}>
              <span aria-hidden="true" className="mb-2 flex h-[60px] overflow-hidden rounded-control border border-border2"><span data-theme={t.left} className="w-[60%] bg-bg" /><span data-theme={t.right} className={cn('flex-1', t.value === 'system' ? 'bg-bg' : t.value === 'high-contrast' ? 'bg-text' : 'bg-card')} /></span>
              <b className="block">{t.name}</b><span className="text-[12px] text-muted">{t.about}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Candles">
        <div className="grid items-start gap-x-10 gap-y-4 min-[760px]:grid-cols-2">
          <CandlePreview up={p.candleUp} down={p.candleDown} hollowUp={p.hollowUpCandles} />
          <div className="flex flex-col gap-3">
            <Choice label="Colours" disabled={busy} value={own || !pair ? 'own' : pair.value} options={[...PAIRS, { value: 'own' as const, label: 'My own colours' }]} onChange={(v) => { const x = PAIRS.find((o) => o.value === v); setOwn(!x); if (x) void update('appearance', { candleUp: x.up, candleDown: x.down }); }} />
            {(own || !pair) && <div className="grid grid-cols-2 gap-3">{colour('Rising', 'candleUp')}{colour('Falling', 'candleDown')}</div>}
            <Toggle label="Hollow rising candles" checked={p.hollowUpCandles} disabled={busy} onChange={(hollowUpCandles) => void update('appearance', { hollowUpCandles })} />
            <Toggle label="Show grid" checked={p.showChartGrid} disabled={busy} onChange={(showChartGrid) => void update('appearance', { showChartGrid })} />
            <Toggle label="Show crosshair" checked={p.showCrosshair} disabled={busy} onChange={(showCrosshair) => void update('appearance', { showCrosshair })} />
          </div>
        </div>
      </Section>
      <Section title="Dots on the stock lines">
        <div className="grid items-start gap-x-10 gap-y-4 min-[760px]:grid-cols-2">
          <DotPreview looks={p} />
          <div className="flex flex-col gap-3">
            <Choice label="Dot colours" hint="The dots that travel along every line in StartOva Intelligence." disabled={busy} value={p.stageDots} options={DOTS} onChange={(stageDots) => void update('appearance', { stageDots })} />
            {p.stageDots === 'own' && <div className="grid grid-cols-2 gap-3">{colour('On green lines', 'dotUp')}{colour('On red lines', 'dotDown')}</div>}
          </div>
        </div>
      </Section>
    </SettingsPage>
  );
}

export function Trading() {
  const { p, update, busy } = useChoices('trading');
  return (
    <SettingsPage title="Trading" lead="What the order ticket opens with, and how much it asks before sending." needs="set what the ticket opens with">
      <Unread />
      <Section title="Order ticket" actions={<Saved part="trading" />}>
        <div className={choices}>
          <Choice label="Product" hint="Intraday closes the same day. Delivery needs full cash." disabled={busy} value={p.defaultProductType} options={[{ value: 'MIS', label: 'Intraday (MIS)' }, { value: 'CNC', label: 'Delivery (CNC)' }, { value: 'NRML', label: 'Normal (NRML)' }]} onChange={(defaultProductType) => void update('trading', { defaultProductType })} />
          <Choice label="Quantity entered as" hint="The lot size comes from the exchange list." disabled={busy} value={p.defaultQuantityUnit} options={[{ value: 'lots', label: 'Lots' }, { value: 'qty', label: 'Quantity' }]} onChange={(defaultQuantityUnit) => void update('trading', { defaultQuantityUnit })} />
          <Choice label="Lots to start with" disabled={busy} value={String(p.defaultLots)} options={[1, 2, 3, 5, 10].map((n) => ({ value: String(n), label: String(n) }))} onChange={(v) => void update('trading', { defaultLots: Number(v) })} />
        </div>
      </Section>
      <Section title="Confirmation">
        <Toggle label="Ask me before placing an order" hint="Shows side, quantity, product and value first. Every check runs the same either way." checked={p.confirmBeforeOrder} disabled={busy} onChange={(confirmBeforeOrder) => void update('trading', { confirmBeforeOrder })} />
      </Section>
      <Section title="Set somewhere else"><p>Your own daily limits are in <UiLink href="/discipline" className="text-accent hover:underline">Today&apos;s limits</UiLink>. The order type always opens on Market, for the day. The exchange belongs to the contract.</p></Section>
      <Section title="Paper balance"><p className="pb-2.5">Start over with ₹10,00,000. Your order and trade history is kept.</p><ResetBalance /></Section>
    </SettingsPage>
  );
}

const KINDS: ReadonlyArray<[NotificationCategory, string, string]> = [
  ['trade', 'Trading', 'Orders placed, filled, rejected or cancelled'], ['portfolio', 'Portfolio', 'Position and result changes'], ['sentinel', 'Intelligence', 'Readings and structure events'], ['research', 'Research', 'New research output'],
  ['learning', 'Learning', 'Progress and new lessons'], ['broker', 'Broker', 'Connection changes'], ['billing', 'Billing', 'Payments and refunds'], ['announcement', 'Product', 'Updates and announcements'],
];

export function Notifications() {
  const { p, update, busy } = useChoices('notifications');
  return (
    <SettingsPage title="Notifications" lead="Which messages reach you, and how." needs="choose what reaches you">
      <Unread />
      <Section title="In StartOva" actions={<Saved part="notifications" />}>
        {KINDS.map(([kind, label, hint]) => <Toggle key={kind} label={label} hint={hint} checked={p.categories[kind]} disabled={busy} onChange={(on) => void update('notifications', { categories: { ...p.categories, [kind]: on } })} />)}
        <Toggle label="Sound" hint="A short chime while StartOva is open" checked={p.sound} disabled={busy} onChange={(sound) => void update('notifications', { sound })} />
        <p className="pt-2 text-[12px] text-muted">Muting hides messages. The event is still recorded on your account. A price alert you set yourself always reaches you: <UiLink href="/notifications?view=alerts" className="text-accent hover:underline">My alerts</UiLink>.</p>
      </Section>
      <Section title="Email and other ways">
        <Toggle label="End-of-day summary" hint="Your paper portfolio after the close" checked={p.eodSummary} disabled={busy} onChange={(eodSummary) => void update('notifications', { eodSummary })} />
        <Line title="Security and billing emails" text="Sign-in alerts, password changes, receipts"><Tag>Always on</Tag></Line>
        <Line title="Product announcements" text="When something major changes"><Tag>In app and email</Tag></Line>
        <Line title="Text messages" text="Only used for sign-in codes today"><Tag>Not available</Tag></Line>
        <Line title="Phone notifications" text="Nothing can be delivered yet"><Tag>Not available</Tag></Line>
      </Section>
    </SettingsPage>
  );
}
