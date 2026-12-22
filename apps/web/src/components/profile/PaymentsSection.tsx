'use client';

import Link from 'next/link';
import { Badge, Card } from '@startova/ui';
import { money, type OrderStatus } from '@/lib/payments';
import type { AccountOverview } from '@/lib/account';

/**
 * Profile → payment history: every order on the account, newest first, as
 * services/api recorded it from Stripe's signed webhooks. Failed, pending,
 * refunded and disputed payments are shown as what they are.
 */

const STATUS: Record<OrderStatus, { label: string; tone: 'brand' | 'warning' | 'neutral' | 'negative' }> = {
  paid: { label: 'Paid', tone: 'brand' },
  pending: { label: 'Pending', tone: 'warning' },
  processing: { label: 'Processing', tone: 'warning' },
  failed: { label: 'Failed', tone: 'negative' },
  canceled: { label: 'Cancelled', tone: 'neutral' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  partially_refunded: { label: 'Partly refunded', tone: 'neutral' },
  disputed: { label: 'Disputed', tone: 'warning' },
  dispute_lost: { label: 'Dispute lost', tone: 'negative' },
};

export function PaymentsSection({ overview }: { overview: AccountOverview }) {
  return (
    <section id="payments" aria-labelledby="payments-heading" className="scroll-mt-20 space-y-4">
      <header>
        <h2 id="payments-heading" className="text-lg font-bold text-text">
          Payment history
        </h2>
        <p className="mt-0.5 max-w-2xl text-sm text-muted">Every charge on this account, with tax and status. A payment counts only once StartOva has the payment provider&apos;s signed confirmation.</p>
      </header>
      <Card data-testid="profile-payments">
        {overview.payments.length === 0 ? (
          <p className="text-sm text-muted">No payments yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-faint">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">Date</th>
                  <th className="py-1.5 pr-3 font-medium">Item</th>
                  <th className="py-1.5 pr-3 font-medium">Tax</th>
                  <th className="py-1.5 pr-3 font-medium">Total</th>
                  <th className="py-1.5 pr-3 font-medium">Status</th>
                  <th className="py-1.5 font-medium">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {overview.payments.map((p) => {
                  const st = STATUS[p.status] ?? { label: p.status, tone: 'neutral' as const };
                  return (
                    <tr key={p.id}>
                      <td className="py-2 pr-3 text-muted">{new Date(p.paidAt ?? p.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}</td>
                      <td className="py-2 pr-3">
                        <Link href={`/checkout/orders/${p.id}`} className="text-accent hover:underline">
                          {p.label}
                        </Link>
                        {p.status === 'failed' && p.failureReason && <div className="text-xs text-faint">{p.failureReason}</div>}
                      </td>
                      <td className="py-2 pr-3 text-muted">{money(p.taxMinor, p.currency)}</td>
                      <td className="py-2 pr-3 font-semibold text-text">
                        {money(p.totalMinor, p.currency)}
                        {p.refundedMinor > 0 && <div className="text-xs font-normal text-faint">{money(p.refundedMinor, p.currency)} refunded</div>}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </td>
                      <td className="py-2 text-xs">
                        {p.hostedInvoiceUrl ? (
                          <a href={p.hostedInvoiceUrl} target="_blank" rel="noreferrer" className="text-accent hover:underline">
                            Invoice
                          </a>
                        ) : (
                          <span className="text-faint">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </section>
  );
}
