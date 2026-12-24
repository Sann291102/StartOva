'use client';

import { useState } from 'react';
import { Button, DataTable, Dialog, Field, Section, SelectInput, TextInput } from '@startova/ui';
import { admin, type AdminBillingOrderRow } from '@/lib/api';
import { Figures, Page, State, Wait, useAddress, useAsk, useRead, type Tone } from '../parts';
import { count, money, plain, when } from '../words';

const STATUSES = ['paid', 'failed', 'pending', 'processing', 'canceled', 'refunded', 'partially_refunded', 'disputed', 'dispute_lost'];
const TONE: Record<string, Tone> = { paid: 'good', failed: 'bad', pending: 'wait', processing: 'wait', disputed: 'bad', dispute_lost: 'bad' };
const MONTH = 30 * 86_400_000;

/** Payments, refunds and the messages of Stripe (board "Admin-Billing"). */
export function Billing() {
  const [status, setStatus] = useAddress('status', '');
  const [q, setQ] = useAddress('q', '');
  const orders = useRead(() => admin.billing.orders({ limit: 100, status }), status, 30_000);
  const all = useRead(() => admin.billing.orders({ limit: 100 }), 'all', 60_000);
  const messages = useRead(() => admin.billing.webhooks({ limit: 50 }), 'webhooks', 30_000);
  const act = useAsk(() => { orders.refresh(); all.refresh(); messages.refresh(); });
  const [refund, setRefund] = useState<AdminBillingOrderRow | null>(null);
  const [part, setPart] = useState('');

  const rows = (orders.data?.orders ?? []).filter((o) => o.user.email.includes(q.trim().toLowerCase()));
  const known = all.data?.orders;
  const full = known && known.length === 100 ? 'Of the newest 100' : undefined;
  const has = (s: string) => known && known.filter((o) => o.status === s).length;
  const failed = messages.data?.events.filter((e) => e.status === 'failed').length;
  const left = refund ? refund.totalMinor - refund.refundedMinor : 0;
  const minor = part.trim() === '' ? left : Math.round(Number(part) * 100);
  const valid = Number.isInteger(minor) && minor > 0 && minor <= left;
  const goOn = () => {
    if (!refund || !valid) return;
    // One number for this decision: pressed again after a lost answer, it is the same refund.
    const attemptId = crypto.randomUUID();
    const o = refund; const whole = minor === left; const amount = money(minor, o.currency);
    setRefund(null);
    act.ask({ title: `Refund ${amount}?`, effect: <>To {o.user.email}, on the card they paid with. {whole ? 'It is the whole rest of this payment, so what it bought ends.' : `${money(left - minor, o.currency)} of this payment stays, and so does what it bought.`} It cannot be taken back.</>, action: `Refund ${amount}`, reason: 'Why is this refunded?', type: whole ? undefined : amount, run: (reason) => admin.billing.refund(o.id, { amountMinor: minor, reason, attemptId }), after: 'If you try again here, it is the same refund and never a second one.', done: `The refund of ${amount} is begun. Stripe says when it is done.` });
  };
  return (
    <Page id="billing" title="Billing" context="Orders, refunds and payment messages">
      {all.data && !all.data.enabled && <p role="status" className="mb-3 rounded-control bg-amber-bg px-3 py-2.5 text-amber">Payments are not enabled on this server. Nobody can be charged, and nothing can be refunded.</p>}
      <Figures label="Payments" items={[
        { label: 'Paid, 30 days', value: known ? count(known.filter((o) => o.paidAt && Date.now() - new Date(o.paidAt).getTime() < MONTH).length) : null, note: full },
        { label: 'Waiting', value: known ? count(has('pending')! + has('processing')!) : null, note: full },
        { label: 'Disputed', value: known ? count(has('disputed')) : null, tone: has('disputed') ? 'bad' : undefined, note: full },
        { label: 'Failed messages', value: failed === undefined ? null : count(failed), tone: failed ? 'wait' : undefined, note: 'Of the newest 50' },
      ]} />
      <div className="flex flex-col gap-6 pt-4">
        <Section title="Orders" divider={false} actions={<><TextInput aria-label="Customer" placeholder="Customer" value={q} maxLength={254} onChange={(e) => setQ(e.target.value)} className="!w-[220px]" /><SelectInput aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="!w-auto"><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{plain(s)}</option>)}</SelectInput></>}>
          <Wait read={orders} what="The orders">{() => <DataTable caption="Orders" rows={rows} rowKey={(o) => o.id} empty={<span className="text-[13px] text-muted">No order here.</span>} columns={[
            { key: 'when', label: 'When', cell: (o) => when(o.createdAt) }, { key: 'who', label: 'Customer', align: 'left', cell: (o) => <b className="font-semibold">{o.user.email}</b> }, { key: 'for', label: 'For', align: 'left', hideOnPhone: true, cell: (o) => plain(o.itemId) },
            { key: 'amount', label: 'Amount', cell: (o) => <span title={o.refundedMinor > 0 ? `${money(o.refundedMinor, o.currency)} refunded` : undefined}>{money(o.totalMinor, o.currency)}</span> },
            { key: 'status', label: 'Status', align: 'left', cell: (o) => <span title={o.failureReason ?? undefined}><State tone={TONE[o.status] ?? 'none'}>{plain(o.status)}</State></span> },
            { key: 'do', label: <span className="sr-only">Refund</span>, cell: (o) => (o.status === 'paid' || o.status === 'partially_refunded') && o.stripePaymentIntentId && o.totalMinor > o.refundedMinor && <Button size="sm" variant="outline" aria-label={`Refund ${o.user.email}`} onClick={() => { setPart(''); setRefund(o); }}>Refund</Button> },
          ]} />}</Wait>
        </Section>
        <Section title="Payment messages from Stripe"><Wait read={messages} what="The messages">{(d) => <DataTable caption="Payment messages" rows={d.events} rowKey={(e) => e.id} empty={<span className="text-[13px] text-muted">None arrived.</span>} columns={[
          { key: 'when', label: 'When', cell: (e) => when(e.receivedAt) }, { key: 'type', label: 'Type', align: 'left', cell: (e) => <span title={e.type}>{plain(e.type.replace(/\./g, ' '))}</span> },
          { key: 'result', label: 'Result', align: 'left', cell: (e) => <span title={e.lastError ?? undefined}><State tone={e.status === 'failed' ? 'bad' : e.status === 'processed' ? 'good' : 'none'}>{plain(e.status)}{e.status === 'failed' && `, tried ${e.attempts} ${e.attempts === 1 ? 'time' : 'times'}`}</State></span> },
          { key: 'do', label: <span className="sr-only">Try again</span>, cell: (e) => e.status === 'failed' && <Button size="sm" variant="outline" onClick={() => act.ask({ title: 'Try this message again?', effect: 'The server works through the stored message once more. A payment is never counted twice.', action: 'Try again', danger: false, run: () => admin.billing.retryWebhook(e.eventId), done: 'It was tried again.' })}>Try again</Button> },
        ]} />}</Wait></Section>
      </div>
      <Dialog open={refund !== null} title="Refund a payment" onClose={() => setRefund(null)} actions={<><Button variant="danger" disabled={!valid} onClick={goOn}>Go on</Button><Button variant="outline" onClick={() => setRefund(null)}>Go back</Button></>}>
        {refund && <><p>{refund.user.email} paid {money(refund.totalMinor, refund.currency)} for {plain(refund.itemId)}.{refund.refundedMinor > 0 && ` ${money(refund.refundedMinor, refund.currency)} went back already.`}</p><Field label={`Amount in ${refund.currency.toUpperCase()}`} hint={`Leave it empty for the whole rest, ${money(left, refund.currency)}.`} error={part.trim() !== '' && !valid ? `Between 0.01 and ${left / 100}.` : undefined}>{(c) => <TextInput {...c} inputMode="decimal" value={part} maxLength={12} onChange={(e) => setPart(e.target.value.replace(/[^\d.]/g, ''))} />}</Field></>}
      </Dialog>
      {act.window}
    </Page>
  );
}
