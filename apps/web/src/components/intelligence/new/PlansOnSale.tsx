'use client';

import { Section } from '@startova/ui';
import { useFootprintOffered } from '@/lib/intelligence/footprint/api';
import type { Catalog } from '@/lib/payments';
import { PlanCards, type PlanCardsProps } from './PlanCards';

/** The three plans on `/intelligence/plans`. */
export function PlansOnSale({ catalog, owned }: { catalog: Catalog; owned: PlanCardsProps['owned'] }) {
  const footprint = useFootprintOffered().data?.offered === true;
  return (
    <Section title="Three plans of StartOva Intelligence" className="pb-6">
      <p className="max-w-[75ch] pb-3 text-[14px] text-muted">Intelligence explains what was seen in the market, with its evidence. It never tells you what to buy or sell, and every trade here is on paper.</p>
      <PlanCards plans={catalog.intelligencePlans} billing={catalog.billingEnabled} owned={owned} footprint={footprint} agentTrades={catalog.agentPaperTradingOpen} />
    </Section>
  );
}
