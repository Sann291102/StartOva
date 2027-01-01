'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ConfirmAction, DataTable, Dialog, Field, KeyValue, PageHeader, Section, Skeleton, Tag, TextInput, UiLink, Unavailable, buttonClasses } from '@startova/ui';
import { logOut } from '@/components/shell/AccountMenu';
import { deleteAvatar, fetchAccountOverview, fetchAvatarDataUrl, formatRemaining, preparePicture, updateName, uploadAvatar, type AccessState, type AccountOverview, type AccountSubscription } from '@/lib/account';
import { api } from '@/lib/api';
import { cancelSubscription, changeSubscriptionPlan, money, resumeSubscription, updateBillingProfile, type OrderStatus } from '@/lib/payments';
import { qk } from '@/lib/query/keys';
import { useCatalog } from '@/lib/query/useBilling';
import { useSessionStore } from '@/lib/store/sessionStore';

// The page is linked in the rail and fetched beforehand; the forms of billing and Stripe's part are not.
const Billing = dynamic(() => import('./Billing').then((m) => m.Billing), { loading: () => <Skeleton className="h-[120px] w-full" /> });

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '–');
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : 'It did not work. Try again.');
const STATE: Record<AccessState, string> = { active: 'Active', grace: 'Grace days', paused: 'Paused, dispute', past_due: 'Payment due', expired: 'Expired', canceled: 'Ended' };
const PAID: Record<OrderStatus, string> = { paid: 'Paid', pending: 'Pending', processing: 'Processing', failed: 'Failed', canceled: 'Cancelled', refunded: 'Refunded', partially_refunded: 'Partly refunded', disputed: 'Disputed', dispute_lost: 'Dispute lost' };
/** The extras the console can give, in words. */
const EXTRA: Record<string, string> = { sentinel: 'StartOva Intelligence', paper_autopilot: 'Autonomous Paper Trading', ai_research: 'AI research', ai_assistant: 'questions to Tara', ai_tokens: 'length of answers', backtest_runs: 'backtest runs', price_alerts: 'price alerts' };
const buyAt = (plan: string) => (plan.startsWith('intelligence') ? '/intelligence/plans' : '/checkout');

/** The page `/profile` (board "Profile"). Everything comes from one answer of the server, the same rule that opens every page. */
export function Profile() {
  const status = useSessionStore((s) => s.status);
  const offline = useSessionStore((s) => s.offline);
  const q = useQuery({ queryKey: qk.accountOverview(), queryFn: fetchAccountOverview, enabled: status === 'authenticated' });
  const [leaving, setLeaving] = useState(false);
  const landed = useRef(false);
  useEffect(() => {
    if (!q.data || landed.current) return;
    landed.current = true;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [q.data]);

  const page = (children: ReactNode, actions?: ReactNode) => (
    <div className="px-5 pb-10 text-[14px] text-text max-[760px]:px-4 max-[760px]:pb-24"><PageHeader title="Profile" context="Who you are on StartOva, what your account holds, and what you have paid." actions={actions} />{children}</div>
  );
  if (status === 'unauthenticated') return page(offline ? <Unavailable reason="StartOva cannot be reached right now." /> : <div><p className="pb-3">Sign in to see your profile, plans and payments.</p><UiLink href="/login?next=%2Fprofile" className={buttonClasses()}>Sign in</UiLink></div>);
  const d = q.data;
  return page(
    <div data-testid="profile-page" className="flex flex-col gap-5">
      {q.isError && !d ? <Unavailable reason="Your account cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} /> : !d ? <Skeleton className="h-[300px] w-full" /> : (
        <>
          <Identity identity={d.identity} />
          <div className="grid items-start gap-x-8 gap-y-5 min-[1000px]:grid-cols-2">
            <Plans overview={d} />
            <div className="flex min-w-0 flex-col gap-5"><Payments overview={d} /><History overview={d} /></div>
          </div>
        </>
      )}
      {(d || q.isError) && <Section title="Billing details" id="billing" className="scroll-mt-20"><Billing /></Section>}
    </div>,
    <>
      <UiLink href="/settings" className={buttonClasses({ variant: 'outline' })}>Settings</UiLink>
      <Button variant="outline" disabled={leaving} onClick={() => { setLeaving(true); void logOut(); }}>{leaving ? 'Logging out…' : 'Log out'}</Button>
    </>,
  );
}

function Identity({ identity: me }: { identity: AccountOverview['identity'] }) {
  const client = useQueryClient();
  const picture = useQuery({ queryKey: ['account', 'avatar', me.accountId, me.avatarUpdatedAt], queryFn: fetchAvatarDataUrl, enabled: !!me.avatarUpdatedAt });
  const file = useRef<HTMLInputElement>(null);
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const change = useMutation({
    mutationFn: async ({ job, done }: { job: () => Promise<unknown>; done: string }) => { await job(); await client.invalidateQueries({ queryKey: qk.accountOverview() }); return done; },
  });
  const name = [me.firstName, me.lastName].filter(Boolean).join(' ');
  const initials = (name || me.email).split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  const shown = me.avatarUpdatedAt ? picture.data : null;
  const pick = (f: File | undefined) => {
    if (f) change.mutate({ done: 'Picture updated.', job: async () => { const { mime, data } = await preparePicture(f); await uploadAvatar(mime, data); } });
    if (file.current) file.current.value = '';
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    change.mutate({ done: 'Name saved.', job: async () => {
      // For a confirmed address this is the billing name too, and that route keeps Stripe in step.
      if (me.emailVerified) await updateBillingProfile({ firstName: first, lastName: last });
      else await updateName(first, last);
      useSessionStore.setState({ user: await api('/auth/me') });
      setEditing(false);
    } });
  };
  return (
    <section aria-label="Identity" id="identity" data-testid="profile-identity" className="flex flex-wrap items-start gap-x-5 gap-y-4 border-t border-border pt-6">
      {shown
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={shown} alt="Your picture" data-testid="profile-avatar" className="h-[76px] w-[76px] rounded-full object-cover" />
        : <span data-testid="profile-initials" aria-hidden="true" className="grid h-[76px] w-[76px] place-items-center rounded-full bg-fill text-[24px] font-bold text-fill-on">{initials || '?'}</span>}
      <div className="min-w-0 flex-1 basis-[260px]">
        <h2 data-testid="profile-name" className="truncate text-[20px] font-bold leading-6">{name || 'Add your name'}</h2>
        <p className="flex flex-wrap items-center gap-1.5 pb-2.5 text-muted"><span data-testid="profile-email" className="truncate">{me.email}</span><Tag tone={me.emailVerified ? 'plain' : 'amber'}>{me.emailVerified ? 'Verified' : 'Not verified'}</Tag></p>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Choose a picture" data-testid="avatar-input" className="sr-only" tabIndex={-1} onChange={(e) => pick(e.target.files?.[0])} />
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={change.isPending} onClick={() => file.current?.click()}>{me.avatarUpdatedAt ? 'Change picture' : 'Add picture'}</Button>
          {me.avatarUpdatedAt && <Button variant="outline" disabled={change.isPending} onClick={() => change.mutate({ job: deleteAvatar, done: 'Picture removed.' })}>Remove</Button>}
          <Button variant="outline" onClick={() => { change.reset(); setFirst(me.firstName ?? ''); setLast(me.lastName ?? ''); setEditing(true); }}>Edit name</Button>
        </div>
        {!editing && change.isError && <p role="alert" className="pt-2 text-[13px] text-down-text">{said(change.error)}</p>}
        {change.isSuccess && <p role="status" className="pt-2 text-[13px] text-up-text">{change.data}</p>}
      </div>
      <KeyValue className="w-full min-[760px]:w-auto min-[760px]:min-w-[260px]" items={[
        { label: 'Account status', value: <span data-testid="profile-status">{me.status === 'locked' ? `Locked until ${new Date(me.lockedUntil!).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}, too many wrong passwords` : 'Active, paper'}</span> },
        { label: 'Member since', value: <span data-testid="profile-created">{date(me.createdAt)}</span> },
        { label: 'Account ID', value: <><span data-testid="profile-account-id" title={me.accountId} className="inline-block max-w-[150px] truncate align-bottom">{me.accountId}</span> <button type="button" onClick={() => void navigator.clipboard?.writeText(me.accountId).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })} className="min-h-[24px] rounded-tag text-[12px] font-normal text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">{copied ? 'Copied' : 'Copy'}</button></> },
      ]} />
      <Dialog open={editing} title="Edit name" onClose={() => setEditing(false)} busy={change.isPending}>
        <form onSubmit={save} className="flex flex-col gap-3">
          <Field label="First name">{(c) => <TextInput {...c} required maxLength={60} autoComplete="given-name" value={first} onChange={(e) => setFirst(e.target.value)} />}</Field>
          <Field label="Last name">{(c) => <TextInput {...c} required maxLength={60} autoComplete="family-name" value={last} onChange={(e) => setLast(e.target.value)} />}</Field>
          {change.isError && <p role="alert" className="text-[13px] text-down-text">{said(change.error)}</p>}
          <div className="flex gap-2"><Button type="submit" disabled={change.isPending}>{change.isPending ? 'Saving…' : 'Save name'}</Button><Button variant="outline" disabled={change.isPending} onClick={() => setEditing(false)}>Cancel</Button></div>
        </form>
      </Dialog>
    </section>
  );
}

const renewal = (s: AccountSubscription) => (s.renewal === 'auto' ? `Renews on ${date(s.expiresAt)}` : s.renewal === 'ends' ? `Stops on ${date(s.expiresAt)}, it does not renew` : s.renewal === 'manual' ? 'Paid once, it does not renew' : s.source === 'granted' ? 'Granted by StartOva, no renewal' : 'No renewal');

function Plans({ overview: d }: { overview: AccountOverview }) {
  const client = useQueryClient();
  const catalog = useCatalog().data ?? null;
  const [stopping, setStopping] = useState<AccountSubscription | null>(null);
  const [switching, setSwitching] = useState<AccountSubscription | null>(null);
  const [term, setTerm] = useState('');
  const act = useMutation({ mutationFn: async ({ job, done }: { job: () => Promise<unknown>; done: string }) => { await job(); await client.invalidateQueries({ queryKey: qk.accountOverview() }); setStopping(null); setSwitching(null); return done; } });
  const held = [...d.current, ...d.addOns];
  const terms = (s: AccountSubscription) => {
    const family = s.planCode.startsWith('learning') ? 'learning_' : s.planCode.startsWith('sentinel') ? 'sentinel_' : null;
    return family && (s.renewal === 'auto' || s.renewal === 'ends') ? (catalog?.items.filter((i) => i.kind === 'recurring' && i.id.startsWith(family)) ?? []) : [];
  };
  const note = (s: AccountSubscription) => (s.state === 'grace' ? `The term has ended. Access goes on until ${date(s.accessEndsAt)}.` : s.state === 'paused' ? 'A dispute is open on its payment. Access comes back if it is decided for StartOva.' : s.state === 'past_due' ? 'Your last renewal failed. Update your card below; Stripe tries again by itself.' : null);
  return (
    <Section title="Plans" id="subscriptions" data-testid="profile-current" className="scroll-mt-20">
      {held.map((s) => (
        <div key={s.id} data-testid="profile-plan" data-plan={s.planCode} data-state={s.state} className="border-b border-border py-2.5">
          <p className="flex flex-wrap items-baseline justify-between gap-x-4"><b className="font-semibold">{s.plan}{s.isAddOn && <Tag className="ml-2">Add-on</Tag>}</b><span>{s.waitsUntil ? `Waits, starts on ${date(s.waitsUntil)}` : STATE[s.state]}{s.expiresAt && `, until ${date(s.expiresAt)}`}{s.remainingSeconds != null && s.state !== 'paused' && <>, <span data-testid="plan-remaining">{formatRemaining(s.remainingSeconds)}</span> {s.waitsUntil ? 'of its own' : 'left'}</>}</span></p>
          <p data-testid="plan-renewal" className="text-[12px] text-muted">{renewal(s)}</p>
          {note(s) && <p className="pt-1 text-[12px] text-amber">{note(s)}</p>}
          <div className="flex flex-wrap gap-2 pt-2 empty:hidden">
            {s.renewal === 'manual' && s.planCode !== 'autonomous_paper' && <UiLink href={buyAt(s.planCode)} className={buttonClasses({ variant: 'outline' })}>Add another pass</UiLink>}
            {terms(s).length > 1 && <Button variant="outline" onClick={() => { act.reset(); setTerm(''); setSwitching(s); }}>Switch term</Button>}
            {s.canResume && <Button variant="outline" disabled={act.isPending} onClick={() => act.mutate({ job: () => resumeSubscription(s.id), done: 'It renews again.' })}>Renew again</Button>}
            {s.canCancel && <Button variant="danger" onClick={() => { act.reset(); setStopping(s); }}>Stop renewing</Button>}
          </div>
        </div>
      ))}
      <KeyValue items={[{ label: 'Free features', value: <span data-testid={held.length === 0 ? 'profile-free' : undefined}>Always included</span> }, ...(d.grants.length > 0 ? [{ label: 'Given by StartOva', value: d.grants.map((g) => `${EXTRA[g.capability] ?? g.capability}${g.expiresAt ? ` until ${date(g.expiresAt)}` : ''}`).join(', ') }] : [])]} />
      <p className="pt-2.5"><UiLink href="/intelligence/plans" className={buttonClasses(held.length > 0 ? { variant: 'outline' } : undefined)}>See plans</UiLink></p>
      {act.isSuccess && <p role="status" className="pt-2 text-[13px] text-up-text">{act.data}</p>}
      {act.isError && !stopping && !switching && <p role="alert" className="pt-2 text-[13px] text-down-text">{said(act.error)}</p>}
      <ConfirmAction open={stopping !== null} title={`Stop ${stopping?.plan ?? ''} renewing?`} effect="You keep it until the date already paid for. Nothing is refunded." action="Stop renewing" stay="Keep it" busy={act.isPending} error={act.isError ? said(act.error) : null} onClose={() => { act.reset(); setStopping(null); }} onConfirm={() => { if (stopping) act.mutate({ job: () => cancelSubscription(stopping.id), done: 'It does not renew. You keep it until the end of the time you paid for.' }); }} />
      <Dialog open={switching !== null} title="Switch term" busy={act.isPending} onClose={() => setSwitching(null)} actions={<><Button disabled={!term || act.isPending} onClick={() => { if (switching) act.mutate({ job: () => changeSubscriptionPlan(switching.id, term), done: 'The term is changed.' }); }}>{act.isPending ? 'Working…' : 'Continue'}</Button><Button variant="outline" disabled={act.isPending} onClick={() => setSwitching(null)}>Keep it</Button></>}>
        <fieldset><legend className="pb-2">{switching?.plan} runs until {date(switching?.expiresAt ?? null)}.</legend>{switching && terms(switching).map((t) => <label key={t.id} className="flex min-h-[44px] items-center gap-3"><input type="radio" name="term" value={t.id} checked={term === t.id} onChange={() => setTerm(t.id)} className="h-[18px] w-[18px] accent-[var(--fill)]" />{t.label}, {t.priceLabel}</label>)}</fieldset>
        {act.isError && <p role="alert" className="text-[13px] text-down-text">{said(act.error)}</p>}
      </Dialog>
    </Section>
  );
}

function Payments({ overview: d }: { overview: AccountOverview }) {
  return (
    <Section title="Payment history" id="payments" data-testid="profile-payments" className="scroll-mt-20">
      <DataTable caption="Payments" rows={d.payments} rowKey={(p) => p.id} empty={<span className="text-[13px] text-muted">No payments yet.</span>} columns={[
        { key: 'date', label: 'Date', cell: (p) => date(p.paidAt ?? p.createdAt) },
        { key: 'for', label: 'For', align: 'left', cell: (p) => <UiLink href={`/checkout/orders/${p.id}`} className="block min-w-[120px] whitespace-normal py-1 text-accent hover:underline">{p.label}</UiLink> },
        { key: 'tax', label: 'Tax', hideOnPhone: true, cell: (p) => money(p.taxMinor, p.currency) },
        { key: 'amount', label: 'Amount', cell: (p) => <span title={p.refundedMinor > 0 ? `${money(p.refundedMinor, p.currency)} refunded` : undefined}>{money(p.totalMinor, p.currency)}</span> },
        { key: 'status', label: 'Status', align: 'left', cell: (p) => <span title={p.failureReason ?? undefined}>{PAID[p.status] ?? p.status}</span> },
        { key: 'receipt', label: 'Receipt', hideOnPhone: true, cell: (p) => (p.hostedInvoiceUrl ? <a href={p.hostedInvoiceUrl} target="_blank" rel="noreferrer" className="text-accent hover:underline">Open</a> : <span className="text-muted">–</span>) },
      ]} />
    </Section>
  );
}

function History({ overview: d }: { overview: AccountOverview }) {
  return (
    <Section title="Subscription history" id="history" data-testid="profile-history" className="scroll-mt-20">
      <DataTable caption="Subscriptions" rows={d.history} rowKey={(s) => s.id} empty={<span className="text-[13px] text-muted">None yet.</span>} columns={[
        { key: 'plan', label: 'Pass', cell: (s) => s.plan },
        { key: 'state', label: 'State', align: 'left', cell: (s) => STATE[s.state] },
        { key: 'from', label: 'From', cell: (s) => date(s.activatedAt) },
        { key: 'to', label: 'To', cell: (s) => date(s.endedAt ?? s.expiresAt) },
        { key: 'how', label: 'How', align: 'left', hideOnPhone: true, cell: (s) => (s.source === 'granted' ? 'Given' : s.renewal === 'auto' || s.renewal === 'ends' ? 'Renews' : 'Paid once') },
      ]} />
      {d.history.length >= d.limits.history && <p className="pt-2 text-[12px] text-muted">The newest {d.limits.history} are listed.</p>}
    </Section>
  );
}
