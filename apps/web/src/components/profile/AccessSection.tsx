'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Badge, Card, buttonClasses, cn } from '@startova/ui';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useCatalog } from '@/lib/query/useBilling';
import { ConfirmDialog } from '@/components/billing/ConfirmDialog';
import { cancelSubscription, changeSubscriptionPlan, resumeSubscription } from '@/lib/payments';
import { formatRemaining, type AccessState, type AccountOverview, type AccountSubscription } from '@/lib/account';

/**
 * Profile → plans and add-ons, and their history. Every state, date and
 * remaining duration is the server's (`GET /account/overview`); the page
 * formats it and offers only the actions that exist:
 *   · a recurring plan: cancel renewal, resume, switch term
 *     (`/checkout/subscriptions/:id/*`, the existing routes);
 *   · a prepaid pass: buy another, which starts where this one ends;
 *   · a lapsed plan: buy again.
 * Payment always goes through checkout; there is no second payment path.
 */

const STATE_LABEL: Record<AccessState, string> = {
  active: 'Active',
  grace: 'Grace period',
  paused: 'Paused (dispute)',
  past_due: 'Payment due',
  expired: 'Expired',
  canceled: 'Ended',
};

const STATE_TONE: Record<AccessState, 'brand' | 'warning' | 'neutral'> = {
  active: 'brand',
  grace: 'warning',
  paused: 'warning',
  past_due: 'warning',
  expired: 'neutral',
  canceled: 'neutral',
};

/** Capabilities the app gates on, in words. */
const CAPABILITY_LABELS: Record<string, string> = {
  sentinel: 'StartOva Intelligence: live market-structure research with its evidence, and the Learning Hub',
  paper_autopilot: 'Autonomous Paper Trading add-on: agent paper trades in your paper account, paper only',
  ai_research: 'AI-assisted research in the Research workspace',
  ai_assistant: 'Daily AI questions to Tara and the AI research tools',
  ai_tokens: 'Daily AI token allowance for those questions',
  backtest_runs: 'Daily backtest runs',
};

/** Where a lapsed or prepaid plan is bought again. */
function buyPath(planCode: string): string {
  if (planCode === 'intelligence' || planCode === 'autonomous_paper') return '/intelligence/plans';
  return '/checkout';
}

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' }) : '—');

function renewalText(s: AccountSubscription): string {
  switch (s.renewal) {
    case 'auto':
      return `Renews automatically on ${date(s.expiresAt)}`;
    case 'ends':
      return `Renewal cancelled: ends ${date(s.expiresAt)}`;
    case 'manual':
      return 'Prepaid pass: does not renew. Another pass starts where this one ends.';
    default:
      return s.source === 'granted' ? 'Granted by StartOva: no renewal' : 'No renewal';
  }
}

export function AccessSection({ overview, onChanged }: { overview: AccountOverview; onChanged: () => Promise<void> }) {
  const capabilities = useSessionStore((s) => s.capabilities);
  const catalog = useCatalog().data ?? null;
  const [confirmCancel, setConfirmCancel] = useState<AccountSubscription | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  async function act(fn: () => Promise<unknown>, ok: string) {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      await onChanged();
      setNotice({ ok: true, text: ok });
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : 'That did not work. Try again.' });
    } finally {
      setBusy(false);
    }
  }

  const holdings = [...overview.current, ...overview.addOns];

  function Row({ s }: { s: AccountSubscription }) {
    const family = s.planCode.startsWith('learning') ? 'learning_' : s.planCode.startsWith('sentinel') ? 'sentinel_' : null;
    const alternatives =
      family && (s.renewal === 'auto' || s.renewal === 'ends') && catalog
        ? catalog.items.filter((i) => i.kind === 'recurring' && i.id.startsWith(family))
        : [];
    return (
      <li className="rounded-lg border border-border p-3" data-testid="profile-plan" data-plan={s.planCode} data-state={s.state}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-text">{s.plan}</span>
          {s.isAddOn && <Badge tone="neutral">Add-on</Badge>}
          <Badge tone={STATE_TONE[s.state]}>{STATE_LABEL[s.state]}</Badge>
        </div>
        <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-4">
          <div>
            <dt className="text-faint">Activated</dt>
            <dd className="text-text">{date(s.activatedAt)}</dd>
          </div>
          <div>
            <dt className="text-faint">Expires</dt>
            <dd className="text-text" data-testid="plan-expires">{s.expiresAt ? date(s.expiresAt) : 'No end date'}</dd>
          </div>
          <div>
            <dt className="text-faint">Remaining</dt>
            <dd className="text-text" data-testid="plan-remaining">
              {s.state === 'paused' ? 'Paused' : s.remainingSeconds != null ? formatRemaining(s.remainingSeconds) : 'Until cancelled'}
            </dd>
          </div>
          <div>
            <dt className="text-faint">Renewal</dt>
            <dd className="text-text" data-testid="plan-renewal">{renewalText(s)}</dd>
          </div>
        </dl>
        {s.state === 'grace' && (
          <p className="mt-2 text-xs text-amber">The term has ended; access continues for the plan&apos;s grace days{s.accessEndsAt ? ` until ${date(s.accessEndsAt)}` : ''}.</p>
        )}
        {s.state === 'paused' && (
          <p className="mt-2 text-xs text-amber">A dispute is open on the payment for this plan. Access resumes if the dispute is closed in your favour.</p>
        )}
        {s.state === 'past_due' && <p className="mt-2 text-xs text-amber">The last renewal payment failed. Update your card in Billing details below; Stripe retries automatically.</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {s.canCancel && (
            <button type="button" disabled={busy} className={buttonClasses({ size: 'sm', variant: 'ghost' })} onClick={() => setConfirmCancel(s)}>
              Cancel renewal
            </button>
          )}
          {s.canResume && (
            <button
              type="button"
              disabled={busy}
              className={buttonClasses({ size: 'sm', variant: 'outline' })}
              onClick={() => void act(() => resumeSubscription(s.id), 'Renewal resumed.')}
            >
              Resume renewal
            </button>
          )}
          {alternatives.length > 1 && (
            <select
              aria-label={`Switch term for ${s.plan}`}
              disabled={busy}
              defaultValue=""
              onChange={(e) => {
                const next = e.target.value;
                e.target.value = '';
                if (next) void act(() => changeSubscriptionPlan(s.id, next), 'Plan term updated.');
              }}
              className="rounded-lg border border-border2 bg-bg px-2 py-1 text-xs text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus"
            >
              <option value="">Switch term…</option>
              {alternatives.map((alt) => (
                <option key={alt.id} value={alt.id}>
                  {alt.label} ({alt.priceLabel})
                </option>
              ))}
            </select>
          )}
          {s.renewal === 'manual' && (
            <Link href={buyPath(s.planCode)} className={buttonClasses({ size: 'sm', variant: 'outline' })}>
              Extend with another pass
            </Link>
          )}
        </div>
      </li>
    );
  }

  return (
    <section id="subscriptions" aria-labelledby="subscriptions-heading" className="scroll-mt-20 space-y-4">
      <header>
        <h2 id="subscriptions-heading" className="text-lg font-bold text-text">
          Plans and add-ons
        </h2>
        <p className="mt-0.5 max-w-2xl text-sm text-muted">
          What your account holds now. Access is decided by StartOva&apos;s server on every request; this page shows the same answer.
        </p>
      </header>

      {notice && (
        <p role={notice.ok ? 'status' : 'alert'} className={cn('rounded-lg border px-3 py-2 text-xs', notice.ok ? 'border-up/40 text-up' : 'border-down/40 text-down')}>
          {notice.text}
        </p>
      )}

      <Card title="Current plans" data-testid="profile-current">
        {overview.current.length === 0 ? (
          <div className="text-sm text-muted" data-testid="profile-free">
            <p>
              <span className="font-semibold text-text">Free</span>: paper trading, markets, portfolio, orders, learning and research are included.
            </p>
            <Link href="/intelligence/plans" className={cn('mt-3 inline-flex', buttonClasses({ variant: 'primary', size: 'sm' }))}>
              See StartOva Intelligence plans
            </Link>
          </div>
        ) : (
          <ul className="space-y-2">
            {overview.current.map((s) => (
              <Row key={s.id} s={s} />
            ))}
          </ul>
        )}
      </Card>

      <Card title="Add-ons" data-testid="profile-addons">
        {overview.addOns.length === 0 ? (
          <p className="text-sm text-muted">No add-ons. The Autonomous Paper Trading add-on needs StartOva Intelligence first.</p>
        ) : (
          <ul className="space-y-2">
            {overview.addOns.map((s) => (
              <Row key={s.id} s={s} />
            ))}
          </ul>
        )}
      </Card>

      {(overview.grants.length > 0 || capabilities.length > 0) && (
        <Card title="What your access includes">
          {capabilities.length > 0 && (
            <ul className="space-y-1">
              {capabilities.map((c) => (
                <li key={c} className="flex items-start gap-2 text-xs text-muted">
                  <span aria-hidden="true" className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-fill" />
                  <span>{CAPABILITY_LABELS[c] ?? c}</span>
                </li>
              ))}
            </ul>
          )}
          {overview.grants.length > 0 && (
            <p className="mt-2 text-xs text-faint">
              Granted directly by StartOva:{' '}
              {overview.grants.map((g) => `${CAPABILITY_LABELS[g.capability]?.split(':')[0] ?? g.capability}${g.expiresAt ? ` until ${date(g.expiresAt)}` : ''}`).join('; ')}.
            </p>
          )}
        </Card>
      )}

      <Card id="history" title="Subscription history" subtitle={`· latest ${overview.limits.history}`} className="scroll-mt-20" data-testid="profile-history">
        {overview.history.length === 0 ? (
          <p className="text-sm text-muted">No subscriptions yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-faint">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">Plan</th>
                  <th className="py-1.5 pr-3 font-medium">Status</th>
                  <th className="py-1.5 pr-3 font-medium">Activated</th>
                  <th className="py-1.5 pr-3 font-medium">Expires</th>
                  <th className="py-1.5 pr-3 font-medium">Ended</th>
                  <th className="py-1.5 font-medium">How</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {overview.history.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 pr-3 text-text">{s.plan}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={STATE_TONE[s.state]}>{STATE_LABEL[s.state]}</Badge>
                    </td>
                    <td className="py-2 pr-3 text-muted">{date(s.activatedAt)}</td>
                    <td className="py-2 pr-3 text-muted">{date(s.expiresAt)}</td>
                    <td className="py-2 pr-3 text-muted">{date(s.endedAt)}</td>
                    <td className="py-2 text-xs text-muted">{s.source === 'granted' ? 'Granted' : s.renewal === 'auto' || s.renewal === 'ends' ? 'Recurring' : 'Pass'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {holdings.length === 0 && overview.history.some((s) => s.state === 'expired') && (
          <p className="mt-3 text-xs text-muted">
            Your last plan has ended.{' '}
            <Link href={buyPath(overview.history.find((s) => s.state === 'expired')!.planCode)} className="text-accent hover:underline">
              Buy again
            </Link>
          </p>
        )}
      </Card>

      <ConfirmDialog
        open={confirmCancel !== null}
        title="Cancel renewal?"
        body={confirmCancel ? <>{confirmCancel.plan} will not renew. You keep access until {date(confirmCancel.expiresAt)}.</> : null}
        confirmLabel="Cancel renewal"
        busy={busy}
        onCancel={() => setConfirmCancel(null)}
        onConfirm={() => {
          const s = confirmCancel!;
          setConfirmCancel(null);
          void act(() => cancelSubscription(s.id), 'Renewal cancelled. Access continues until the end of the period.');
        }}
      />
    </section>
  );
}
