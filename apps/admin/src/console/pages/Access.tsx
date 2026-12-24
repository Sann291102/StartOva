'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, DataTable, Field, KeyValue, Section, TextInput } from '@startova/ui';
import { admin, type AuditRow, type IntelligenceAccessView } from '@/lib/api';
import { Columns, Page, State, Wait, useAddress, useRead } from '../parts';
import { date, when } from '../words';

const DAY = 86_400_000;
const REASON_MIN = 10;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
/** The end of that day in India. */
const endOf = (day: string) => new Date(`${day}T23:59:59+05:30`).toISOString();
const text = (v: unknown) => (typeof v === 'string' ? v : null);

/** Give or take Intelligence for one customer (board "Admin-Access"). */
export function Access() {
  const [asked, setAsked] = useAddress('email', '');
  const [email, setEmail] = useState(asked);
  const [view, setView] = useState<IntelligenceAccessView | null>(null);
  const [until, setUntil] = useState(() => inDays(30));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const changes = useRead(async () => {
    const [given, taken] = await Promise.all(['intelligence.access.granted', 'intelligence.access.revoked'].map((eventType) => admin.auditLog({ eventType, hours: 2160 })));
    return [...given!.rows, ...taken!.rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 15);
  }, `changes${done ?? ''}`, 60_000);

  const look = useCallback(async (address: string) => {
    if (!address) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try { setView(await admin.intelligenceAccess.view(address)); } catch (e) { setView(null); setError(e instanceof Error ? e.message : 'It could not be read.'); } finally { setBusy(false); }
  }, []);
  useEffect(() => { if (asked) void look(asked); }, [asked, look]);
  const find = (e: FormEvent) => { e.preventDefault(); const next = email.trim().toLowerCase(); if (next === asked) void look(next); else setAsked(next); };

  const ready = view !== null && !busy && reason.trim().length >= REASON_MIN && until >= inDays(0) && until <= inDays(400);
  async function change(give: boolean) {
    if (!view || !ready) return;
    setBusy(true);
    setError(null);
    try {
      setView(await admin.intelligenceAccess[give ? 'grant' : 'revoke'](view.user.email, reason.trim(), endOf(until)));
      setDone(give ? `Access is granted until ${date(endOf(until))}.` : `Access is taken away until ${date(endOf(until))}.`);
      setReason('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'It did not work.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Page id="intel-access" title="Intelligence access" context="Give or take access for one customer">
      <Columns side={
        <Section title="Changes" meta="90 days" divider={false}><Wait read={changes} what="The changes">{(rows) => <DataTable<AuditRow> caption="Changes" rows={rows} rowKey={(r) => r.id} empty={<span className="text-[13px] text-muted">None.</span>} columns={[
          { key: 'when', label: 'When', cell: (r) => date(r.createdAt) }, { key: 'who', label: 'Who', align: 'left', cell: (r) => <span title={text(r.metadata?.reason) ?? undefined}>{r.user?.email ?? 'Gone'}</span> },
          { key: 'what', label: 'What', align: 'left', cell: (r) => (r.eventType.endsWith('granted') ? `Until ${date(text(r.metadata?.expiresAt))}` : 'Taken away') },
        ]} />}</Wait></Section>
      }>
        <Section title="Look up a customer" divider={false}><form onSubmit={find} className="flex gap-2"><TextInput type="email" required aria-label="Customer email" data-testid="intel-access-email" placeholder="Customer email" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} className="max-w-[360px]" /><Button type="submit" variant="outline" disabled={busy}>Look up</Button></form></Section>
        {error && <p role="alert" className="text-down-text">{error}</p>}
        {done && <p role="status" data-testid="intel-access-done" className="text-up-text">{done}</p>}
        {view && (
          <Section title={view.user.email}>
            <div data-testid="intel-access-decision" data-allowed={view.decision.allowed} data-reason={view.decision.reason}><KeyValue items={[
              { label: 'Access now', value: view.decision.allowed ? <State tone="good">Yes{view.decision.until ? `, until ${date(view.decision.until)}` : ''}</State> : <State tone="none">None</State> },
              { label: 'Why', value: view.decision.text },
              { label: 'Earlier changes', value: view.history.length === 0 ? 'None' : String(view.history.length) },
            ]} /></div>
            <div className="grid gap-3 pt-4 min-[760px]:grid-cols-[180px_1fr]">
              <Field label="Until">{(c) => <TextInput {...c} type="date" data-testid="intel-access-until" min={inDays(0)} max={inDays(400)} value={until} onChange={(e) => setUntil(e.target.value)} />}</Field>
              <Field label="Reason, required" hint={`At least ${REASON_MIN} characters. It stays in the record.`}>{(c) => <TextInput {...c} data-testid="intel-access-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
            </div>
            <div className="flex flex-wrap gap-2 pt-3"><Button data-testid="intel-access-grant" disabled={!ready} onClick={() => void change(true)}>Give access until {date(endOf(until))}</Button><Button variant="danger" data-testid="intel-access-revoke" disabled={!ready} onClick={() => void change(false)}>Take access away</Button></div>
            <p className="pt-2 text-[12px] text-muted">Every action here is written to the audit log with your name. Taking away wins over a plan until the date you choose.</p>
            {view.history.length > 0 && <ul className="pt-4">{view.history.map((h) => <li key={h.createdAt} data-testid="intel-access-history-row" className="flex flex-wrap justify-between gap-x-4 border-t border-border py-2 text-[13px]"><span><b className="font-semibold">{h.granted ? 'Given' : 'Taken away'}</b>{h.expiresAt && ` until ${date(h.expiresAt)}`}{h.inForce && ', counts now'}<span className="block text-[12px] text-muted">{h.reason}</span></span><span className="text-[12px] text-muted">{when(h.createdAt)}</span></li>)}</ul>}
          </Section>
        )}
        <Section title="Who has it without this page"><p className="text-[13px]">Everybody with a pass of StartOva Intelligence, and earlier subscribers, who keep it at no charge.</p></Section>
      </Columns>
    </Page>
  );
}
