'use client';

import { useEffect, useState } from 'react';
import { Button, DataTable, KeyValue, Section, SegmentedControl, SelectInput, Tabs, Tag, TextInput, UiLink, buttonClasses } from '@startova/ui';
import { admin, type OperatorRow } from '@/lib/api';
import { useMe } from '../Frame';
import { ROLE_NAMES } from '../nav';
import { Columns, Page, State, To, Wait, useAddress, useAsk, useRead } from '../parts';
import { NONE, ago, auditDetail, auditWhat, auditWho, count, date, eventName, money, plain, share, when } from '../words';

const COUNTRY = (code: string | null) => { if (!code) return NONE; try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code; } catch { return code; } };
const EXPERIENCE: Record<string, string> = { beginner: 'New to trading', intermediate: 'Some', advanced: 'Experienced', expert: 'Experienced' };
const experience = (level: string | null) => (level ? (EXPERIENCE[level.toLowerCase()] ?? plain(level)) : NONE);
const PeopleTabs = ({ current }: { current: string }) => { const me = useMe(); return <Tabs label="People" current={current} items={[{ href: '/people', label: 'Customers' }, ...(me.may('accounts') ? [{ href: '/people/roles', label: 'Roles' }] : [])]} />; };

const GROUPS = [{ value: 'all', label: 'All' }, { value: 'free', label: 'Free' }, { value: 'paying', label: 'Paying' }, { value: 'ending', label: 'Ending soon' }, { value: 'new', label: 'New' }];

/** Everybody with an account (board "Admin-People"). */
export function People() {
  const [group, setGroup] = useAddress('group', 'all');
  const [asked, setAsked] = useAddress('q', '');
  const [pageText, setPage] = useAddress('page', '0');
  const page = Math.max(0, Number.parseInt(pageText, 10) || 0);
  const [typed, setTyped] = useState(asked);
  useEffect(() => { const t = setTimeout(() => { if (typed.trim() !== asked) setAsked(typed.trim()); }, 300); return () => clearTimeout(t); }, [typed, asked, setAsked]);
  const read = useRead(() => admin.customers({ q: asked, group, page }), `${group}|${asked}|${page}`, 60_000);
  return (
    <Page id="people" title="People" context={read.data ? `${count(read.data.total)} ${group === 'all' && !asked ? 'customers' : 'found'}` : undefined}>
      <PeopleTabs current="/people" />
      <div className="flex flex-wrap items-center gap-2 py-3"><TextInput aria-label="Email address" placeholder="Email address" maxLength={254} value={typed} onChange={(e) => setTyped(e.target.value)} className="max-w-[300px]" /><SegmentedControl label="Which customers" options={GROUPS} value={group} onChange={setGroup} /></div>
      <Wait read={read} what="The customers" height="h-[320px]">
        {(d) => (
          <>
            <DataTable caption="Customers" rows={d.customers} rowKey={(c) => c.id} empty="Nobody here." columns={[
              { key: 'email', label: 'Email', cell: (c) => <UiLink href={`/people/${c.id}`} className="font-semibold hover:text-accent">{c.email}</UiLink> },
              { key: 'joined', label: 'Joined', cell: (c) => date(c.createdAt) },
              { key: 'country', label: 'Country', align: 'left', hideOnPhone: true, cell: (c) => c.country ?? NONE },
              { key: 'experience', label: 'Experience', align: 'left', hideOnPhone: true, cell: (c) => experience(c.experienceLevel) },
              { key: 'orders', label: 'Orders', hideOnPhone: true, cell: (c) => count(c.orders) },
              { key: 'trades', label: 'Trades', hideOnPhone: true, cell: (c) => count(c.trades) },
              { key: 'plan', label: 'Plan', align: 'left', cell: (c) => (c.plans.length === 0 ? 'Free' : c.plans.map((p) => `${p.name}${p.until ? `, until ${date(p.until)}` : ''}`).join('; ')) },
              { key: 'state', label: 'State', align: 'left', cell: (c) => (c.suspendedAt ? <State tone="bad">Suspended</State> : c.isAdmin ? 'Admin' : c.emailVerifiedAt ? '' : 'Not verified') },
            ]} />
            {(page > 0 || (page + 1) * d.pageSize < d.total) && <div className="flex items-center gap-2 pt-3"><Button variant="outline" disabled={page === 0} onClick={() => setPage(String(page - 1))}>Newer</Button><Button variant="outline" disabled={(page + 1) * d.pageSize >= d.total} onClick={() => setPage(String(page + 1))}>Older</Button><span className="text-[12px] text-muted">Page {page + 1} of {Math.ceil(d.total / d.pageSize)}</span></div>}
          </>
        )}
      </Wait>
    </Page>
  );
}

const STATES: Record<string, string> = { active: 'Active', grace: 'In its grace days', paused: 'Paused, dispute', past_due: 'Payment due' };

/** One customer on one page (board "Admin-Customer"). Counts, not positions: what somebody trades is theirs. */
export function Customer({ id }: { id: string }) {
  const me = useMe();
  const read = useRead(() => admin.customer(id), id, 300_000);
  const act = useAsk(read.refresh);
  const [copied, setCopied] = useState(false);
  const c = read.data;
  return (
    <Page id="customer" title={c?.account.email ?? 'Customer'} context={c ? `Customer since ${date(c.account.createdAt)}` : undefined} actions={c && <>{me.may('access') && <UiLink href={`/intelligence-access?email=${encodeURIComponent(c.account.email)}`} className={buttonClasses({ variant: 'outline' })}>Give access</UiLink>}<Button variant="outline" onClick={() => void navigator.clipboard?.writeText(c.account.id).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })}>{copied ? 'Copied' : 'Copy account ID'}</Button></>}>
      <p className="pb-3"><To href="/people">All customers</To></p>
      <Wait read={read} what="This customer" height="h-[420px]">
        {(d) => (
          <Columns side={<>
            <Section title="What happened" divider={false} actions={me.may('audit') && <To href={`/audit?q=${encodeURIComponent(d.account.email)}&window=2160`}>All events</To>}>
              <DataTable caption="What happened" rows={d.events.slice(0, 10)} rowKey={(e) => e.id} empty="Nothing recorded." columns={[{ key: 'when', label: 'When', cell: (e) => when(e.createdAt) }, { key: 'what', label: 'Event', align: 'left', cell: (e) => eventName(e.eventType) }]} />
            </Section>
            {(me.may('help') || me.may('accounts') || me.may('billing')) && (
              <Section title="Operator actions">
                <div className="flex flex-col gap-2">
                  {me.may('billing') && <UiLink href={`/billing?q=${encodeURIComponent(d.account.email)}`} className={buttonClasses({ variant: 'outline' })}>Refund a payment</UiLink>}
                  {me.may('help') && !d.account.emailVerified && <Button variant="outline" onClick={() => act.ask({ title: 'Send verification again?', effect: `${d.account.email} gets a new link. The older one stops working.`, action: 'Send', danger: false, reason: 'Who asked for it?', run: (r) => admin.sendVerification(id, r), done: 'A link was asked for. Recent deliveries on the page Messages show whether it went out.' })}>Send verification again</Button>}
                  {me.may('help') && <Button variant="outline" onClick={() => act.ask({ title: 'Send a password reset email?', effect: `${d.account.email} gets a code to set a new password. The password stays as it is until then.`, action: 'Send', danger: false, reason: 'Who asked for it?', run: (r) => admin.sendPasswordReset(id, r), done: 'A code was asked for. Recent deliveries on the page Messages show whether it went out.' })}>Send password reset email</Button>}
                  {me.may('help') && <Button variant="danger" onClick={() => act.ask({ title: 'Sign out every device?', effect: `Every session of ${d.account.email} ends now. They can sign in again.`, action: 'Sign out every device', reason: 'Why?', run: (r) => admin.signOutEverywhere(id, r), done: 'Every device is signed out.' })}>Sign out every device</Button>}
                  {me.may('accounts') && (d.account.suspendedAt
                    ? <Button variant="outline" onClick={() => act.ask({ title: 'Open this account again?', effect: `${d.account.email} can sign in again.`, action: 'Open the account', danger: false, reason: 'Why?', run: (r) => admin.restore(d.account.email, r), done: 'The account is open again.' })}>Open the account again</Button>
                    : !d.account.isAdmin && <Button variant="danger" onClick={() => act.ask({ title: 'Suspend this account?', effect: `${d.account.email} is signed out everywhere and cannot sign in. Nothing is deleted, and you can open it again.`, action: 'Suspend', reason: 'Why? The person does not see this.', run: (r) => admin.suspend(d.account.email, r), done: 'The account is suspended.' })}>Suspend the account</Button>)}
                </div>
                <p className="pt-2 text-[12px] text-muted">Every action asks for a reason and is recorded with your name. Deleting an account stays with the customer.</p>
              </Section>
            )}
            {d.actions.length > 0 && <Section title="Done by operators"><ul>{d.actions.map((a) => { const row = { eventType: 'admin.action', metadata: a.metadata }; return <li key={a.id} className="border-b border-border py-1.5 text-[13px]"><span className="flex justify-between gap-3"><b className="font-semibold">{auditWhat(row)}</b><span className="shrink-0 text-muted">{when(a.createdAt)}</span></span><span className="text-[12px] text-muted">{auditWho(row)}. {auditDetail(row)}</span></li>; })}</ul></Section>}
          </>}>
            {d.account.suspendedAt && <p role="status" className="rounded-control border border-down px-3 py-2.5 text-down-text">Suspended since {when(d.account.suspendedAt)}. Reason: {d.account.suspendedReason}</p>}
            <div className="grid gap-x-8 gap-y-6 min-[760px]:grid-cols-2">
              <Section title="Account" divider={false}><KeyValue items={[
                { label: 'Email', value: d.account.emailVerified ? 'Verified' : 'Not verified' },
                { label: 'Sign-in', value: [d.account.signIn.password && 'Password', d.account.signIn.google && 'Google', d.account.signIn.phone && 'Phone'].filter(Boolean).join(', ') || 'None' },
                { label: 'Country', value: COUNTRY(d.account.country) }, { label: 'Experience', value: experience(d.account.experienceLevel) },
                { label: 'Active sessions', value: count(d.account.sessions) }, { label: 'Last sign-in', value: when(d.account.lastSignInAt) },
              ]} /></Section>
              <Section title="Plan" divider={false} actions={me.may('billing') && <To href={`/billing?q=${encodeURIComponent(d.account.email)}`}>Billing</To>}><KeyValue items={d.plans.length === 0 ? [{ label: 'Plan', value: 'Free' }] : d.plans.map((p) => ({ label: p.name, value: `${STATES[p.state] ?? plain(p.state)}${p.until ? `, until ${date(p.until)}` : ''}${p.source === 'granted' ? ', given' : ''}` }))} /></Section>
            </div>
            <Section title="Paper account and learning" meta="Counts only. Their positions stay private."><KeyValue columnWidth={200} items={[
              { label: 'Orders', value: count(d.paper.orders) }, { label: 'Trades', value: count(d.paper.trades) }, { label: 'Agent profile bound', value: d.paper.agentProfiles > 0 ? count(d.paper.agentProfiles) : 'No' },
              { label: 'Last start over', value: d.paper.lastResetAt ? date(d.paper.lastResetAt) : 'Never' }, { label: 'Lessons read', value: `${d.learning.lessonsRead} of ${d.learning.lessons}` }, { label: 'Quiz accuracy', value: d.learning.accuracy === null ? 'No answers' : share(d.learning.accuracy) },
            ]} /></Section>
            <Section title="Payments"><DataTable caption="Payments" rows={d.payments} rowKey={(p) => p.id} empty={<span className="text-[13px] text-muted">No payments.</span>} columns={[
              { key: 'date', label: 'Date', cell: (p) => date(p.paidAt ?? p.createdAt) }, { key: 'for', label: 'For', align: 'left', cell: (p) => p.label },
              { key: 'amount', label: 'Amount', cell: (p) => money(p.totalMinor, p.currency) }, { key: 'status', label: 'Status', align: 'left', cell: (p) => plain(p.status) },
            ]} /></Section>
          </Columns>
        )}
      </Wait>
      {act.window}
    </Page>
  );
}

/** What each role may do, in the words of the console. The marks come from the server's own list. */
const ABILITIES: ReadonlyArray<[string, string]> = [
  ['look', 'See overview and health'], ['people', 'Find a customer'], ['help', 'Send links again, end sessions'], ['audit', 'Read the audit log'], ['messages', 'Send announcements and test emails'], ['billing', 'Refund a payment'],
  ['agents', 'Watch the paper agents, halt, flatten'], ['arm', 'Arm an execution profile'], ['access', 'Give or take access'], ['accounts', 'Suspend accounts, change roles'],
];

/** Operators and their rights (board "Admin-Roles"). */
export function Roles() {
  const me = useMe();
  const read = useRead(admin.operators, 'operators', 60_000);
  const act = useAsk(read.refresh);
  const change = (o: OperatorRow, role: string) => act.ask({ title: `Make ${o.email} ${ROLE_NAMES[role]}?`, effect: 'It counts from their next click on.', action: 'Change the role', reason: 'Why?', run: (r) => admin.setRole(o.id, role, r), done: 'The role is changed.' });
  return (
    <Page id="roles" title="People" context="Who can do what">
      <PeopleTabs current="/people/roles" />
      <Wait read={read} what="The operators" height="h-[320px]">
        {(d) => (
          <div className="flex flex-col gap-6 pt-3">
            <DataTable caption="Rights by role" rows={ABILITIES} rowKey={([right]) => right} columns={[{ key: 'action', label: 'Action', cell: ([, name]) => name }, ...d.roles.map((r) => ({ key: r.role, label: ROLE_NAMES[r.role] ?? r.role, align: 'left' as const, cell: ([right]: [string, string]) => (r.rights.includes(right) ? 'Yes' : '') }))]} />
            <p className="-mt-3 text-[12px] text-muted">The server decides every permission; hiding a button is never the protection.</p>
            <Section title="Operators" meta="A new operator is made on the server, with a password only they know">
              <DataTable caption="Operators" rows={d.operators} rowKey={(o) => o.id} columns={[
                { key: 'email', label: 'Email', cell: (o) => <b className="font-semibold">{o.email}</b> },
                { key: 'role', label: 'Role', align: 'left', cell: (o) => (`operator:${o.id}` === me.id ? <>{ROLE_NAMES[o.role] ?? o.role} <Tag className="ml-1">You</Tag></> : <SelectInput aria-label={`Role of ${o.email}`} value={o.role} onChange={(e) => change(o, e.target.value)} className="!w-[130px]">{d.roles.map((r) => <option key={r.role} value={r.role}>{ROLE_NAMES[r.role] ?? r.role}</option>)}</SelectInput>) },
                { key: 'seen', label: 'Last here', cell: (o) => ago(o.lastSeenAt) },
                { key: 'state', label: 'State', align: 'left', cell: (o) => (o.disabledAt ? <State tone="none">Closed</State> : <State tone="good">Open</State>) },
                { key: 'do', label: <span className="sr-only">Change</span>, cell: (o) => `operator:${o.id}` !== me.id && (o.disabledAt
                  ? <Button size="sm" variant="outline" onClick={() => act.ask({ title: `Open the console for ${o.email}?`, effect: `They can sign in again as ${ROLE_NAMES[o.role]}.`, action: 'Open', danger: false, reason: 'Why?', run: (r) => admin.setOperatorEnabled(o.id, true, r), done: 'They can sign in again.' })}>Open</Button>
                  : <Button size="sm" variant="danger" onClick={() => act.ask({ title: `Close the console for ${o.email}?`, effect: 'Their next click is refused. What they did stays in the record.', action: 'Close', reason: 'Why?', run: (r) => admin.setOperatorEnabled(o.id, false, r), done: 'The console is closed for them.' })}>Close</Button>) },
              ]} />
            </Section>
          </div>
        )}
      </Wait>
      {act.window}
    </Page>
  );
}
