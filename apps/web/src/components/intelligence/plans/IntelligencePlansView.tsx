'use client';

import { useCallback, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AUTONOMOUS_PAPER_PASSES,
  GST_NOTE,
  INTELLIGENCE_PASSES,
  passDuration,
  passPerDayInr,
  type PassTerm,
} from '@startova/types';
import { buttonClasses, cn, CandleLoader } from '@startova/ui';
import { Reveal } from '@/components/common/Reveal';
import { useSessionStore } from '@/lib/store/sessionStore';
import { useCatalog } from '@/lib/query/useBilling';
import type { CatalogItem } from '@/lib/payments';

/**
 * The StartOva Intelligence plans (owner pricing 2026-12-22).
 *
 * Two products, each a prepaid pass for a fixed number of days with GST added
 * at checkout: StartOva Intelligence, and the Autonomous Paper Trading add-on,
 * which needs Intelligence first. A pass does not renew by itself; buying
 * another of the same product adds its days after the one already running.
 *
 * Prices render from `@startova/types` at once and are replaced by
 * `/payments/catalog` when it lands; the server is authoritative, and the
 * checkout charges only the server's amount. Whether the add-on can be bought
 * at all comes from the server too (`available`), so this page never offers
 * something the checkout would refuse.
 *
 * Buying happens on /checkout (Stripe). This view never navigates anywhere
 * else and never reloads; a redeemed code reports up via `onActivated`.
 */
export function IntelligencePlansView({ onActivated }: { onActivated: () => void }) {
  const router = useRouter();
  const refreshSession = useSessionStore((s) => s.init);
  const redeemCoupon = useSessionStore((s) => s.redeemCoupon);
  const hasIntelligence = useSessionStore((s) => s.hasCapability('sentinel'));
  const hasAddon = useSessionStore((s) => s.hasCapability('paper_autopilot'));

  const catalog = useCatalog().data ?? null;
  const [busyItem, setBusyItem] = useState<string | null>(null);

  const [couponCode, setCouponCode] = useState('HashtagStartOvaSetup100');
  const [couponMsg, setCouponMsg] = useState<{ success?: boolean; text: string } | null>(null);
  const [redeeming, setRedeeming] = useState(false);

  const billingEnabled = Boolean(catalog?.billingEnabled);
  const fromServer = (id: string): CatalogItem | undefined => catalog?.items.find((i) => i.id === id);
  // Unknown until the catalog lands; treat as not on sale rather than flash a buy button.
  const addonOnSale = AUTONOMOUS_PAPER_PASSES.some((p) => fromServer(p.id)?.available === true);

  const buy = useCallback(
    (itemId: string) => {
      if (!billingEnabled) return;
      setBusyItem(itemId);
      router.push(`/checkout?item=${encodeURIComponent(itemId)}`);
    },
    [billingEnabled, router],
  );

  const handleRedeem = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (redeeming) return;
      setRedeeming(true);
      setCouponMsg(null);
      try {
        const res = await redeemCoupon(couponCode);
        setCouponMsg({ success: res.success, text: res.message });
        if (res.success) {
          await refreshSession();
          onActivated();
        }
      } finally {
        setRedeeming(false);
      }
    },
    [redeeming, redeemCoupon, couponCode, refreshSession, onActivated],
  );

  return (
    <div className="mx-auto max-w-[1100px]" data-testid="intelligence-plans">
      <Reveal>
        <p className="text-[11px] font-bold uppercase tracking-wide text-purple">StartOva Intelligence</p>
        <h1 className="mt-2.5 max-w-2xl text-[28px] font-extrabold leading-tight tracking-tightTrack text-text sm:text-[34px]">
          See how the market is structured, and why.
        </h1>
        <p className="mt-3.5 max-w-2xl text-[13.5px] leading-relaxed text-muted">
          StartOva&apos;s research agents read live market structure through the session and keep the evidence behind
          every reading. Intelligence explains what they saw; it never tells you what to buy or sell.
        </p>
      </Reveal>

      {catalog && !billingEnabled && (
        <div className="mt-6 rounded-lg border border-border bg-card px-3.5 py-2.5 text-[12.5px] text-muted">
          {catalog.notice || 'Payments are not enabled yet. No account can be charged.'}
        </div>
      )}

      <Reveal className="mt-10">
        <h2 className="text-[19px] font-extrabold tracking-tightTrack text-text">StartOva Intelligence</h2>
        <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">
          The Intelligence workstation, the agents&apos; research with its evidence, your pinned symbols, and the
          Learning Hub. {hasIntelligence ? 'You have it now: another pass adds its days after the one running.' : ''}
        </p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="intelligence-passes">
          {INTELLIGENCE_PASSES.map((p) => (
            <PassCard
              key={p.id}
              pass={p}
              server={fromServer(p.id)}
              highlight={p.term === 'Half-Yearly'}
              busy={busyItem === p.id}
              disabled={!billingEnabled}
              ctaLabel={billingEnabled ? (hasIntelligence ? 'Add days' : 'Checkout') : 'Unavailable'}
              onBuy={buy}
            />
          ))}
        </div>
      </Reveal>

      <Reveal className="mt-12">
        <h2 className="text-[19px] font-extrabold tracking-tightTrack text-text">Autonomous Paper Trading add-on</h2>
        <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">
          Lets StartOva&apos;s agent open and close simulated trades in your paper account from Intelligence research,
          inside the limits you set. Paper only: no real order is ever placed, and no broker is involved. Needs StartOva
          Intelligence.
        </p>
        <p className="mt-2 text-[12px] font-medium text-text" data-testid="addon-state">
          {!addonOnSale
            ? 'Not on sale yet. Nothing here can be bought until it opens.'
            : hasAddon
              ? 'You have the add-on: another pass adds its days after the one running.'
              : !hasIntelligence
                ? 'Get StartOva Intelligence first; the add-on works on top of it.'
                : 'Available with your Intelligence plan.'}
        </p>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" data-testid="addon-passes">
          {AUTONOMOUS_PAPER_PASSES.map((p) => (
            <PassCard
              key={p.id}
              pass={p}
              server={fromServer(p.id)}
              busy={busyItem === p.id}
              disabled={!billingEnabled || !addonOnSale || !hasIntelligence}
              ctaLabel={
                !addonOnSale ? 'Not on sale yet' : !hasIntelligence ? 'Needs Intelligence' : billingEnabled ? 'Checkout' : 'Unavailable'
              }
              onBuy={buy}
            />
          ))}
        </div>
      </Reveal>

      <p className="mt-6 text-[11.5px] leading-relaxed text-faint">
        Prices are in Indian rupees. {GST_NOTE} Each pass is paid once and does not renew by itself. Payments are processed
        by Stripe; StartOva never sees your card details. StartOva Intelligence is research and education: it does not
        place orders, and paying for it does not change how or whether your orders execute.
      </p>

      <Reveal className="mt-10">
        <form onSubmit={handleRedeem} className="space-y-2.5 rounded-xl border border-border bg-card p-4 shadow-elev2">
          <p className="text-xs font-semibold text-text">Have a code?</p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value)}
              placeholder="Enter coupon code"
              className="w-full max-w-sm rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-xs text-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-focus"
            />
            <button
              type="submit"
              disabled={redeeming}
              className={cn(buttonClasses({ variant: 'outline', size: 'sm' }), redeeming && 'opacity-60')}
            >
              {redeeming ? 'Redeeming…' : 'Redeem'}
            </button>
          </div>
          {couponMsg && (
            <p className={`text-xs font-medium ${couponMsg.success ? 'text-up' : 'text-down'}`}>{couponMsg.text}</p>
          )}
        </form>
      </Reveal>
    </div>
  );
}

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

function PassCard({
  pass,
  server,
  highlight,
  busy,
  disabled,
  ctaLabel,
  onBuy,
}: {
  pass: PassTerm;
  server: CatalogItem | undefined;
  highlight?: boolean;
  busy: boolean;
  disabled: boolean;
  ctaLabel: string;
  onBuy: (id: string) => void;
}) {
  // The server's amount wins once the catalog lands.
  const total = server ? server.amountLabel : inr(pass.priceInr);
  return (
    <div
      data-testid={`pass-${pass.id}`}
      className={cn(
        'relative flex flex-col rounded-2xl border bg-card p-5 shadow-elev2',
        highlight ? 'border-purple' : 'border-border',
      )}
    >
      {highlight && (
        <span className="absolute -top-2.5 left-5 rounded-full bg-purple px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
          Lowest per day
        </span>
      )}
      <div className="text-[13px] font-bold text-text">{pass.term}</div>
      <div className="mt-3 flex items-baseline gap-1.5">
        <span className="text-[26px] font-extrabold tracking-tightTrack text-text" data-testid="pass-price">
          {total}
        </span>
        <span className="text-[12px] font-medium text-muted">+ GST</span>
      </div>
      <p className="mt-1 text-[12px] text-muted">
        {passDuration(pass)}
        {pass.days > 1 ? ` · about ${inr(passPerDayInr(pass))}/day` : ''}
      </p>
      <button
        type="button"
        onClick={() => onBuy(pass.id)}
        disabled={disabled || busy}
        className={cn(
          buttonClasses({ variant: highlight ? 'primary' : 'outline', size: 'sm' }),
          'mt-5 w-full justify-center',
          (disabled || busy) && 'cursor-not-allowed opacity-60',
        )}
      >
        {busy && <CandleLoader size="sm" decorative />}
        {busy ? 'Starting…' : ctaLabel}
      </button>
    </div>
  );
}
