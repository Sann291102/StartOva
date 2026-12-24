'use client';

import { AUTONOMOUS_PAPER_PASSES, GST_NOTE, INTELLIGENCE_PASSES, passDuration, passPerDayInr, type PassTerm } from '@startova/types';
import { Section, Skeleton, Tag, UiLink, buttonClasses } from '@startova/ui';
import { useCatalog } from '@/lib/query/useBilling';
import { useSessionStore } from '@/lib/store/sessionStore';

const inr = (n: number) => `₹${n.toLocaleString('en-IN')}`;

/**
 * `/intelligence/plans` (board "Intelligence-Plans"): two products, each a pass for a
 * number of days. The prices stand here at once and the server's take their place;
 * what can be bought is only the server's answer, and the checkout charges only the
 * server's amount.
 */
export function Plans() {
  const status = useSessionStore((s) => s.status);
  const has = useSessionStore((s) => s.hasCapability('sentinel'));
  const hasAddon = useSessionStore((s) => s.hasCapability('paper_autopilot'));
  const catalog = useCatalog().data ?? null;
  if (status === 'idle' || status === 'loading') return <div className="px-5 py-5"><Skeleton className="h-[420px] w-full" /></div>;

  const billing = Boolean(catalog?.billingEnabled);
  const item = (id: string) => catalog?.items.find((i) => i.id === id);
  // Until the server has answered nothing is for sale, rather than a button that appears and goes.
  const addonOnSale = AUTONOMOUS_PAPER_PASSES.some((p) => item(p.id)?.available === true);
  const lowest = INTELLIGENCE_PASSES.reduce((a, b) => (passPerDayInr(b) < passPerDayInr(a) ? b : a)).id;
  const cards = (passes: readonly PassTerm[], word: string | null, testId: string) => (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(230px,100%),1fr))] gap-3" data-testid={testId}>
      {passes.map((p) => (
        <div key={p.id} data-testid={`pass-${p.id}`} className="flex flex-col gap-1 rounded-card border border-border bg-card p-[18px]">
          <h3 className="flex justify-between text-[14px] font-bold">{p.term}{p.id === lowest && <Tag tone="accent">Lowest per day</Tag>}</h3>
          <span className="text-[26px] font-bold leading-tight tabular-nums" data-testid="pass-price">{item(p.id)?.amountLabel ?? inr(p.priceInr)}</span>
          <span className="text-[12px] text-muted">+ GST</span>
          <span className="text-[12px]">{passDuration(p)}{p.days > 1 && `, about ${inr(passPerDayInr(p))} a day`}</span>
          {word ? <button type="button" disabled className={buttonClasses({ variant: 'outline', className: 'mt-2.5 w-full opacity-60' })}>{word}</button>
            : <UiLink href={`/checkout?item=${encodeURIComponent(p.id)}`} className={buttonClasses({ className: 'mt-2.5 w-full' })}>{testId === 'intelligence-passes' ? (has ? 'Add days' : 'Checkout') : hasAddon ? 'Add days' : 'Checkout'}</UiLink>}
        </div>
      ))}
    </div>
  );

  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24" data-testid="intelligence-plans">
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2 pb-3.5 pt-[18px]">
        <h1 className="text-[20px] font-bold leading-7">See how the market is structured, and why</h1>
        {catalog && !billing && <p className="text-[13px] text-muted">{catalog.notice || 'Payments are not enabled yet. No account can be charged.'}</p>}
      </header>
      <Section title="StartOva Intelligence" className="pb-6">
        <p className="max-w-[75ch] pb-3 text-[14px] text-muted">The Intelligence workstation, the agents’ research with its evidence, your pinned symbols, and the Learning Hub. Intelligence explains what the agents saw. It never tells you what to buy or sell.{has && ' You have it now: another pass adds its days after the one running.'}</p>
        {cards(INTELLIGENCE_PASSES, billing ? null : 'Unavailable', 'intelligence-passes')}
      </Section>
      <Section title="Autonomous Paper Trading add-on" className="pb-6">
        <p className="max-w-[75ch] text-[14px] text-muted">Lets StartOva’s agent open and close simulated trades in your paper account from Intelligence research, inside the limits you set. Paper only: no real order is ever placed. Needs StartOva Intelligence.</p>
        <p className="pb-3 pt-1 text-[13px]" data-testid="addon-state">{!addonOnSale ? 'Not on sale yet. Nothing here can be bought until it opens.' : hasAddon ? 'You have the add-on: another pass adds its days after the one running.' : !has ? 'Get StartOva Intelligence first; the add-on works on top of it.' : 'Available with your Intelligence plan.'}</p>
        {cards(AUTONOMOUS_PAPER_PASSES, !addonOnSale ? 'Not on sale yet' : !has ? 'Needs Intelligence' : billing ? null : 'Unavailable', 'addon-passes')}
      </Section>
      <p className="max-w-[90ch] text-[12px] text-muted">{GST_NOTE} Each pass is paid once and does not renew by itself. Payments are processed by Stripe; StartOva never sees your card details. Paying does not change how or whether your orders execute. <UiLink href="/settings/subscription" className="text-accent hover:underline">Your plan and bills</UiLink></p>
    </div>
  );
}
