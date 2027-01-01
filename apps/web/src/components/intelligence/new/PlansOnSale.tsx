'use client';

import { Section, Skeleton } from '@startova/ui';
import { useIntelligenceAccess } from '@/lib/intelligence/api';
import { useFootprintOffered } from '@/lib/intelligence/footprint/api';
import type { Catalog } from '@/lib/payments';
import { PlanCards } from './PlanCards';

/** The three plans on `/intelligence/plans`. */
export function PlansOnSale({ catalog }: { catalog: Catalog }) {
  // What somebody has is the server's decision, grants by StartOva included.
  const access = useIntelligenceAccess(true);
  const footprint = useFootprintOffered().data?.offered === true;
  if (access.isPending) return <Skeleton className="h-[420px] w-full" />;
  const a = access.data;
  const owned = !a?.allowed ? null : a.included ? 'included' : a.agents ? 'gold' : 'basic';
  return (
    <Section title="Three plans of StartOva Intelligence" className="pb-6">
      <p className="max-w-[75ch] pb-3 text-[14px] text-muted">Intelligence explains what was seen in the market, with its evidence. It never tells you what to buy or sell, and every trade here is on paper.</p>
      <PlanCards plans={catalog.intelligencePlans} billing={catalog.billingEnabled} owned={owned} footprint={footprint} agentTrades={catalog.agentPaperTradingOpen} />
    </Section>
  );
}
