'use client';

import { useState, type FormEvent } from 'react';
import { admin, type IntelligenceAccessView } from '@/lib/api';
import { Empty, Panel, Pill, SectionTitle, Table, Td, Th } from '@/components/ui';

/**
 * StartOva Intelligence access (M5 phase 3), owner and admins only.
 *
 * Look up one customer by email: whether they can open Intelligence, why, and
 * every grant or revoke so far. A change needs a reason and an expiry date,
 * and the API writes it with an audit row naming the admin. Nothing here
 * takes payment: the add-on is not on sale yet.
 *
 * Access policy (owner decision, 2026-12-20): Sentinel subscribers from
 * before the add-on gate's cutoff keep access at no charge; newer ones need
 * the add-on; an admin grant or revoke wins either way.
 */

const REASON_LABEL: Record<IntelligenceAccessView['decision']['reason'], string> = {
  admin_grant: 'Admin grant',
  admin_revoked: 'Admin revoke',
  sentinel: 'Sentinel (gate off)',
  addon_plan: 'Add-on plan',
  existing_sentinel: 'Existing Sentinel subscriber',
  addon_required: 'Needs the add-on',
  no_sentinel: 'No Sentinel access',
};

/** Date and time in IST: an expiry needs the day, not only the clock. */
function fmtWhen(iso: string): string {
  return `${new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST`;
}

/** End of the chosen day in IST, as an ISO instant. */
function endOfDayIst(date: string): string {
  return new Date(`${date}T23:59:59+05:30`).toISOString();
}

function inDays(n: number): string {
  return new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

export default function IntelligenceAccessPage() {
  const [email, setEmail] = useState('');
  const [view, setView] = useState<IntelligenceAccessView | null>(null);
  const [reason, setReason] = useState('');
  const [until, setUntil] = useState(inDays(30));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const lookup = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      setView(await admin.intelligenceAccess.view(email.trim()));
    } catch (err) {
      setView(null);
      setError(err instanceof Error ? err.message : 'Lookup failed');
    } finally {
      setBusy(false);
    }
  };

  const change = async (granted: boolean) => {
    if (!view) return;
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      const fn = granted ? admin.intelligenceAccess.grant : admin.intelligenceAccess.revoke;
      setView(await fn(view.user.email, reason.trim(), endOfDayIst(until)));
      setDone(granted ? 'Access granted and audited.' : 'Access revoked and audited.');
      setReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The change was not saved');
    } finally {
      setBusy(false);
    }
  };

  const reasonOk = reason.trim().length >= 8 && reason.trim().length <= 300;
  const d = view?.decision;

  return (
    <div className="space-y-4" data-testid="intel-access-admin">
      <SectionTitle>Intelligence Access</SectionTitle>
      <p className="max-w-3xl text-[12px] text-muted">
        Existing AI Sentinel subscribers keep StartOva Intelligence at no charge when the add-on gate goes on; newer subscribers need the
        add-on, which is not on sale yet. Use this page to grant or revoke access for one customer. Every change needs a reason and an
        expiry date and is written to the audit log.
      </p>

      <Panel title="Look up a customer">
        <form className="flex flex-wrap items-end gap-2 p-4" onSubmit={lookup}>
          <label className="flex flex-col gap-1 text-[11px] text-muted">
            Email
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-72 rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-[12.5px] text-white"
              data-testid="intel-access-email"
            />
          </label>
          <button type="submit" disabled={busy || !email.trim()} className="rounded-md border border-white/15 px-3 py-1.5 text-[12px] disabled:opacity-50">
            Look up
          </button>
        </form>
      </Panel>

      {error && (
        <p role="alert" className="text-[12px] text-down" data-testid="intel-access-error">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="text-[12px] text-up" data-testid="intel-access-done">
          {done}
        </p>
      )}

      {view && d && (
        <>
          <Panel title={view.user.email} subtitle={`Add-on gate ${d.gate === 'on' ? 'ON' : 'OFF'}`}>
            <div className="flex flex-wrap items-center gap-3 p-4 text-[12.5px]" data-testid="intel-access-decision" data-allowed={d.allowed} data-reason={d.reason}>
              <Pill tone={d.allowed ? 'good' : 'bad'}>{d.allowed ? 'Has access' : 'No access'}</Pill>
              <span>{REASON_LABEL[d.reason]}</span>
              <span className="text-muted">{d.text}</span>
              {d.until && <span className="text-muted">until {fmtWhen(d.until)}</span>}
            </div>
          </Panel>

          <Panel title="Change access" subtitle="A reason and an expiry date are required. Both are stored and audited.">
            <div className="flex flex-wrap items-end gap-2 p-4">
              <label className="flex flex-col gap-1 text-[11px] text-muted">
                Reason (8 to 300 characters)
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={300}
                  className="w-96 rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-[12.5px] text-white"
                  data-testid="intel-access-reason"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px] text-muted">
                Ends (end of day, IST)
                <input
                  type="date"
                  value={until}
                  min={inDays(1)}
                  max={inDays(400)}
                  onChange={(e) => setUntil(e.target.value)}
                  className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 text-[12.5px] text-white"
                  data-testid="intel-access-until"
                />
              </label>
              <button
                type="button"
                disabled={busy || !reasonOk || !until}
                onClick={() => change(true)}
                className="rounded-md border border-up/40 bg-up/10 px-3 py-1.5 text-[12px] text-up disabled:opacity-50"
                data-testid="intel-access-grant"
              >
                Grant access
              </button>
              <button
                type="button"
                disabled={busy || !reasonOk || !until}
                onClick={() => change(false)}
                className="rounded-md border border-down/40 bg-down/10 px-3 py-1.5 text-[12px] text-down disabled:opacity-50"
                data-testid="intel-access-revoke"
              >
                Revoke access
              </button>
            </div>
          </Panel>

          <Panel title="History" subtitle="Every grant and revoke for this customer, newest first. The newest unexpired one is in force.">
            {view.history.length === 0 ? (
              <Empty>No admin grant or revoke for this customer.</Empty>
            ) : (
              <Table
                head={
                  <>
                    <Th>When</Th>
                    <Th>Change</Th>
                    <Th>Reason</Th>
                    <Th>Ends</Th>
                    <Th>By</Th>
                    <Th>In force</Th>
                  </>
                }
              >
                {view.history.map((h) => (
                  <tr key={`${h.createdAt}|${h.granted}`} data-testid="intel-access-history-row">
                    <Td>{fmtWhen(h.createdAt)}</Td>
                    <Td>{h.granted ? 'Grant' : 'Revoke'}</Td>
                    <Td>{h.reason}</Td>
                    <Td>{h.expiresAt ? fmtWhen(h.expiresAt) : '—'}</Td>
                    <Td>{h.grantedBy}</Td>
                    <Td>{h.inForce ? 'Yes' : 'No'}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
