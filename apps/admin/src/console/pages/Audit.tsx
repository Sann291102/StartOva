'use client';

import { useEffect, useState } from 'react';
import { Button, DataTable, SegmentedControl, SelectInput, TextInput } from '@startova/ui';
import { admin, type AuditRow } from '@/lib/api';
import { Figures, Page, Wait, saveCsv, useAddress, useRead, useWindow } from '../parts';
import { NONE, auditDetail, auditWhat, auditWho, count, eventName, when } from '../words';

const GROUPS = [{ value: 'all', label: 'All' }, { value: 'operators', label: 'Operators and agents' }, { value: 'billing', label: 'Billing' }, { value: 'signin', label: 'Sign-in' }];
const WINDOWS = [{ value: '1', label: '1h' }, { value: '6', label: '6h' }, { value: '24', label: '24h' }, { value: '168', label: '7d' }, { value: '2160', label: '90d' }];

/** "Chrome, Windows" from what a browser says about itself. A help for the eye, not a proof. */
function device(agent: string | null): string {
  if (!agent) return NONE;
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /Chrome\//.test(agent) ? 'Chrome' : /Firefox\//.test(agent) ? 'Firefox' : /Safari\//.test(agent) ? 'Safari' : 'Other';
  const system = /iPhone|iPad/.test(agent) ? 'iPhone or iPad' : /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : /Mac OS/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : null;
  return system ? `${browser}, ${system}` : browser;
}

/** Everything that was recorded (board "Admin-Audit"). Nothing here can be changed. */
export function Audit() {
  const span = useWindow(WINDOWS);
  const [group, setGroup] = useAddress('group', 'all');
  const [eventType, setEventType] = useAddress('event', '');
  const [asked, setAsked] = useAddress('q', '');
  const [typed, setTyped] = useState(asked);
  useEffect(() => { const t = setTimeout(() => { if (typed.trim() !== asked) setAsked(typed.trim()); }, 400); return () => clearTimeout(t); }, [typed, asked, setAsked]);
  const filter = { group, eventType, q: asked, hours: span.value };
  const key = JSON.stringify(filter);
  const read = useRead(() => admin.auditLog(filter), key, 20_000);
  const sums = useRead(() => admin.auditTotals(span.value), `sums${span.value}`, 60_000);
  const t = sums.data?.totals; const kinds = sums.data?.kinds ?? [];
  const [older, setOlder] = useState<{ key: string; rows: AuditRow[]; more: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState<string | null>(null);
  const extra = older?.key === key ? older : null;
  // The first page is read again and again; what moved out of it is still in the older ones.
  const rows = read.data ? Array.from(new Map([...read.data.rows, ...(extra?.rows ?? [])].map((r) => [r.id, r])).values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) : [];
  const more = async () => {
    setBusy(true);
    setFault(null);
    try { const next = await admin.auditLog({ ...filter, before: rows[rows.length - 1]!.createdAt }); setOlder({ key, rows: [...rows, ...next.rows], more: next.more }); } catch (e) { setFault(e instanceof Error ? e.message : 'Older rows cannot be read.'); } finally { setBusy(false); }
  };
  const save = () => saveCsv(`startova-audit-${new Date().toISOString().slice(0, 10)}.csv`, ['When (UTC)', 'Event', 'Who', 'Address', 'Device', 'Detail'], rows.map((r) => [r.createdAt, auditWhat(r), auditWho(r), r.ip, device(r.userAgent), auditDetail(r)]));
  return (
    <Page id="audit" title="Audit" context="Every sign-in event and every operator action" actions={<>{span.picker}<Button variant="outline" disabled={rows.length === 0} onClick={save}>Download CSV</Button></>}>
      <Wait read={read} what="The audit log" height="h-[420px]">
        {(d) => (
          <>
            <Figures label="In this window" items={[{ label: 'Events', value: t ? count(t.events) : null }, { label: 'Operator actions', value: t ? count(t.operators) : null }, { label: 'Refused sign-ins', value: t ? count(t.refused) : null, tone: t && t.refused > 0 ? 'wait' : undefined }, { label: 'Different people', value: t ? count(t.people) : null }]} />
            <div className="flex flex-wrap items-center gap-2 py-3">
              <SegmentedControl label="Kind of event" options={GROUPS} value={group} onChange={setGroup} />
              <SelectInput aria-label="Event" value={eventType} onChange={(e) => setEventType(e.target.value)} className="!w-auto max-w-[260px]"><option value="">All events</option>{eventType && !kinds.some((k) => k.eventType === eventType) && <option value={eventType}>{eventName(eventType)}</option>}{kinds.map((k) => <option key={k.eventType} value={k.eventType}>{eventName(k.eventType)} ({k.count})</option>)}</SelectInput>
              <TextInput aria-label="Email or address" placeholder="Email or address" maxLength={254} value={typed} onChange={(e) => setTyped(e.target.value)} className="max-w-[260px]" />
            </div>
            <DataTable caption="Events" rows={rows} rowKey={(r) => r.id} empty="Nothing in this window." columns={[
              { key: 'when', label: 'When', cell: (r) => <span className="whitespace-nowrap">{when(r.createdAt)}</span> },
              { key: 'event', label: 'Event', align: 'left', cell: (r) => <b className="font-semibold" title={r.eventType}>{auditWhat(r)}</b> },
              { key: 'who', label: 'Who', align: 'left', cell: (r) => auditWho(r) },
              { key: 'address', label: 'Address', align: 'left', hideOnPhone: true, cell: (r) => r.ip ?? '' },
              { key: 'device', label: 'Device', align: 'left', hideOnPhone: true, cell: (r) => <span title={r.userAgent ?? undefined}>{r.userAgent ? device(r.userAgent) : ''}</span> },
              { key: 'detail', label: 'Detail', align: 'left', hideOnPhone: true, cell: (r) => <span className="block max-w-[360px] truncate" title={auditDetail(r)}>{auditDetail(r)}</span> },
            ]} />
            {fault && <p role="alert" className="pt-2 text-down-text">{fault}</p>}
            {(extra ? extra.more : d.more) && <Button variant="outline" disabled={busy} onClick={() => void more()} className="mt-3">{busy ? 'Reading…' : 'Show older'}</Button>}
            <p className="pt-3 text-[12px] text-muted">The console has no way to change or delete a row here, owners included. The file holds the rows shown.</p>
          </>
        )}
      </Wait>
    </Page>
  );
}
