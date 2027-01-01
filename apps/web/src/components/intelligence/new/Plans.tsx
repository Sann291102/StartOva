'use client';

import { GST_NOTE, INTELLIGENCE_PASSES } from '@startova/types';
import { Section, Skeleton, UiLink } from '@startova/ui';
import { useCatalog } from '@/lib/query/useBilling';
import { useSessionStore } from '@/lib/store/sessionStore';
import { PassCards } from './PassCards';
import { PlansOnSale } from './PlansOnSale';

/**
 * `/intelligence/plans`: Basic, Gold and Premium once the server sells them (owner
 * decision 2027-01-01), and until then the one pass of the board "Intelligence-Plans".
 * What can be bought is only the server's answer, and the checkout charges only the
 * server's amount.
 */
export function Plans() {
  const status = useSessionStore((s) => s.status);
  const has = useSessionStore((s) => s.hasCapability('sentinel'));
  const agents = useSessionStore((s) => s.hasCapability('intelligence_agents'));
  const q = useCatalog();
  const catalog = q.data ?? null;
  const three = Boolean(catalog?.intelligencePlans?.length);
  // What is sold is the server's answer: an earlier price must not stand here first.
  if (status === 'idle' || status === 'loading' || q.isPending) return <div className="px-5 py-5"><Skeleton className="h-[420px] w-full" /></div>;

  const billing = Boolean(catalog?.billingEnabled);
  return (
    <div className="px-5 pb-10 max-[760px]:px-4 max-[760px]:pb-24" data-testid="intelligence-plans">
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2 pb-3.5 pt-[18px]">
        <h1 className="text-[20px] font-bold leading-7">See how the market is structured, and why</h1>
        {catalog && !billing && <p className="text-[13px] text-muted">{catalog.notice || 'Payments are not enabled yet. No account can be charged.'}</p>}
      </header>
      {three ? <PlansOnSale catalog={catalog!} owned={has ? (agents ? 'gold' : 'basic') : null} /> : <Section title="StartOva Intelligence" className="pb-6">
        <p className="max-w-[75ch] pb-3 text-[14px] text-muted">The Intelligence workstation, the agents’ research with its evidence, your pinned symbols, and the Learning Hub. Intelligence explains what the agents saw. It never tells you what to buy or sell.{has && ' You have it now: another pass adds its days after the one running.'}</p>
        {catalog?.agentPaperTradingOpen && (
          <p className="max-w-[75ch] pb-3 text-[14px] text-muted" data-testid="agent-paper-included">
            Agent paper trading is included. In Intelligence, under {has ? <UiLink href="/intelligence?view=agents" className="text-accent hover:underline">Agents</UiLink> : 'Agents'}, you agree to its terms, set your limits and press Start. StartOva’s agent then opens and closes simulated trades in your paper account. Paper only: no real order is ever placed.
          </p>
        )}
        <PassCards passes={INTELLIGENCE_PASSES} word={billing ? null : 'Unavailable'} testId="intelligence-passes" action={has ? 'Add days' : 'Checkout'} catalog={catalog} />
      </Section>}
      <p className="max-w-[90ch] text-[12px] text-muted">{GST_NOTE} Each {three ? 'plan' : 'pass'} is paid once and does not renew by itself. Payments are processed by Stripe; StartOva never sees your card details. Paying does not change how or whether your orders execute. <UiLink href="/settings/subscription" className="text-accent hover:underline">Your plan and bills</UiLink></p>
    </div>
  );
}
