'use client';

import { AUTONOMOUS_PAPER_PASSES, GST_NOTE, INTELLIGENCE_PASSES } from '@startova/types';
import { Section, Skeleton, UiLink } from '@startova/ui';
import { useCatalog } from '@/lib/query/useBilling';
import { useSessionStore } from '@/lib/store/sessionStore';
import { PassCards } from './PassCards';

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
  // Until the server has answered nothing is for sale, rather than a button that appears and goes.
  const addonOnSale = AUTONOMOUS_PAPER_PASSES.some((p) => catalog?.items.find((i) => i.id === p.id)?.available === true);
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24" data-testid="intelligence-plans">
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2 pb-3.5 pt-[18px]">
        <h1 className="text-[20px] font-bold leading-7">See how the market is structured, and why</h1>
        {catalog && !billing && <p className="text-[13px] text-muted">{catalog.notice || 'Payments are not enabled yet. No account can be charged.'}</p>}
      </header>
      <Section title="StartOva Intelligence" className="pb-6">
        <p className="max-w-[75ch] pb-3 text-[14px] text-muted">The Intelligence workstation, the agents’ research with its evidence, your pinned symbols, and the Learning Hub. Intelligence explains what the agents saw. It never tells you what to buy or sell.{has && ' You have it now: another pass adds its days after the one running.'}</p>
        <PassCards passes={INTELLIGENCE_PASSES} word={billing ? null : 'Unavailable'} testId="intelligence-passes" action={has ? 'Add days' : 'Checkout'} catalog={catalog} />
      </Section>
      <Section title="Autonomous Paper Trading add-on" className="pb-6">
        <p className="max-w-[75ch] text-[14px] text-muted">Lets StartOva’s agent open and close simulated trades in your paper account from Intelligence research, inside the limits you set. Paper only: no real order is ever placed. Needs StartOva Intelligence.</p>
        <p className="pb-3 pt-1 text-[13px]" data-testid="addon-state">{!addonOnSale ? 'Not on sale yet. Nothing here can be bought until it opens.' : hasAddon ? 'You have the add-on: another pass adds its days after the one running.' : !has ? 'Get StartOva Intelligence first; the add-on works on top of it.' : 'Available with your Intelligence plan.'}</p>
        <PassCards passes={AUTONOMOUS_PAPER_PASSES} word={!addonOnSale ? 'Not on sale yet' : !has ? 'Needs Intelligence' : billing ? null : 'Unavailable'} testId="addon-passes" action={hasAddon ? 'Add days' : 'Checkout'} catalog={catalog} />
      </Section>
      <p className="max-w-[90ch] text-[12px] text-muted">{GST_NOTE} Each pass is paid once and does not renew by itself. Payments are processed by Stripe; StartOva never sees your card details. Paying does not change how or whether your orders execute. <UiLink href="/settings/subscription" className="text-accent hover:underline">Your plan and bills</UiLink></p>
    </div>
  );
}
