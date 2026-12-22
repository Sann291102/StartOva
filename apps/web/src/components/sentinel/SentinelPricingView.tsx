'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SENTINEL_TERMS, SENTINEL_TRIAL, sentinelSaving, usd } from '@startova/types';
import { buttonClasses, cn } from '@startova/ui';
import { Reveal } from '@/components/common/Reveal';
import { useCatalog, useTrialStatus } from '@/lib/query/useBilling';
import { PricingTierCard, type PricingTier } from './pricing/PricingTierCard';
import { TrialOffer } from './pricing/TrialOffer';
import { SentinelPreview } from './pricing/SentinelPreview';
import { FeatureList } from './pricing/FeatureList';

/**
 * What `/sentinel` renders for a signed-in account without the capability.
 *
 * A VIEW, NOT A ROUTE. It replaced a standalone public `/sentinel/pricing`
 * (archived 2026-08-15): the page is the same, but it now renders inside the
 * workspace shell, so the sidebar stays put and buying flips this view for the
 * workspace with no navigation at all. Everything that made the old route
 * awkward — a public marketing page that had to bootstrap its own session, then
 * `router.replace` you somewhere else after payment — was a consequence of it
 * being a separate route.
 *
 * Callers guarantee an authenticated session, so there is no signed-out branch
 * here. This component never navigates except to /checkout, and never reloads.
 * Its "Have a code?" box was removed on 2026-12-22 with the public setup codes
 * (audit P0-2). Nothing renders this view since the customer Sentinel
 * workspace was retired; it is kept, unchanged otherwise, until a cleanup PR.
 *
 * Prices render from `@startova/types` immediately and are overwritten by
 * `/payments/catalog` when it lands — the server is authoritative, but the page
 * must never show a priceless card while waiting for it.
 */
export function SentinelPricingView() {
  const router = useRouter();

  // Shares the cached catalogue with /checkout rather than fetching its own —
  // two screens quoting the same prices must not be able to disagree.
  const catalog = useCatalog().data ?? null;
  const trialStatus = useTrialStatus().data ?? null;
  const [busyItem, setBusyItem] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);



  /**
   * Buying happens on /checkout (Stripe): billing address, tax, saved cards
   * and 3-D Secure all live there, in one place. The order page refreshes the
   * session once the webhook confirms payment, which flips this view.
   */
  const buy = useCallback(
    (itemId: string) => {
      if (!catalog?.billingEnabled) return;
      setBusyItem(itemId);
      setMessage(null);
      router.push(`/checkout?item=${encodeURIComponent(itemId)}`);
    },
    [catalog, router],
  );

  const billingEnabled = Boolean(catalog?.billingEnabled);
  const ctaLabel = billingEnabled ? 'Checkout' : 'Unavailable';

  const tiers: PricingTier[] = SENTINEL_TERMS.map((t) => {
    const fromServer = catalog?.items.find((i) => i.id === t.id);
    const saving = sentinelSaving(t);
    return {
      id: t.id,
      term: t.term,
      totalLabel: fromServer?.amountLabel ?? usd(t.total),
      monthlyLabel: usd(t.monthly),
      months: t.months,
      savingLabel: saving > 0 ? usd(saving) : undefined,
      highlight: t.months === 6,
    };
  });
  tiers.push({ id: 'coming_soon', term: 'More terms', placeholder: true });

  const trial = catalog?.trial ?? {
    id: SENTINEL_TRIAL.id,
    label: `Sentinel Pro — ${SENTINEL_TRIAL.term}`,
    days: SENTINEL_TRIAL.days,
    amountMinor: SENTINEL_TRIAL.price,
    amountLabel: usd(SENTINEL_TRIAL.price),
    dailyRateLabel: usd(SENTINEL_TRIAL.dailyRate),
    discountPct: SENTINEL_TRIAL.discountPct,
  };

  return (
    <div className="mx-auto max-w-[1100px]">
      <Reveal>
        <p className="text-[11px] font-bold uppercase tracking-wide text-purple">Premium workspace</p>
        <h1 className="mt-2.5 max-w-2xl text-[28px] font-extrabold leading-tight tracking-tightTrack text-text sm:text-[34px]">
          A second set of eyes on the market.
        </h1>
        <p className="mt-3.5 max-w-2xl text-[13.5px] leading-relaxed text-muted">
          This plan unlocks StartOva Intelligence, where Sentinel&apos;s reading of market structure now lives
          alongside the other agents. It explains what it saw and why — it never tells you what to buy.
        </p>
      </Reveal>

      {message && (
        <div
          className={`mt-6 rounded-lg border px-3.5 py-2.5 text-[12.5px] ${
            message.tone === 'ok' ? 'border-purple bg-purple-bg text-purple' : 'border-down bg-down-bg text-down'
          }`}
          role="status"
        >
          {message.text}
        </div>
      )}

      {catalog && !billingEnabled && (
        <div className="mt-6 rounded-lg border border-border bg-card px-3.5 py-2.5 text-[12.5px] text-muted">
          {catalog.notice || 'Payments are not enabled yet. No account can be charged.'}
        </div>
      )}

      <Reveal className="mt-12">
        <h2 className="text-[19px] font-extrabold tracking-tightTrack text-text">What Sentinel does</h2>
        <div className="mt-5">
          <FeatureList />
        </div>
      </Reveal>

      <Reveal className="mt-12">
        <h2 className="text-[19px] font-extrabold tracking-tightTrack text-text">What it looks like in use</h2>
        <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">
          An illustration of the shape of an observation — a state, a confidence, and the evidence beneath it.
          Not live market data.
        </p>
        <div className="mt-5">
          <SentinelPreview />
        </div>
      </Reveal>

      <Reveal className="mt-12">
        <TrialOffer
          trial={trial}
          status={trialStatus}
          disabled={!billingEnabled}
          busy={busyItem === trial.id}
          ctaLabel={billingEnabled ? 'Start trial' : 'Unavailable'}
          onStart={() => buy(trial.id)}
        />
      </Reveal>

      <Reveal className="mt-12">
        <h2 className="text-[19px] font-extrabold tracking-tightTrack text-text">Or pick a term</h2>
        <p className="mt-1.5 text-[12.5px] text-muted">
          Billed up front for each term and renewed automatically. Cancel renewal any time in Billing.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {tiers.map((t) => (
            <PricingTierCard
              key={t.id}
              tier={t}
              busy={busyItem === t.id}
              disabled={!billingEnabled}
              ctaLabel={ctaLabel}
              onCheckout={buy}
            />
          ))}
        </div>

        <p className="mt-5 text-[11.5px] leading-relaxed text-faint">
          Prices are in US dollars, before sales tax, which is calculated from your billing address at checkout.
          Payments are processed securely by Stripe. StartOva never sees your card details. Sentinel is observation and education only: it does not place orders, and paying for it does
          not change how or whether your orders execute.
        </p>
      </Reveal>

    </div>
  );
}
