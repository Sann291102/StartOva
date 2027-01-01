import { inr, type IntelligencePlanKey } from '@startova/types';
import { Tag, UiLink, buttonClasses, cn } from '@startova/ui';
import type { PlanOnPage } from '@/lib/payments';

export interface PlanCardsProps {
  /** The server's answer, with what can be bought now. */
  plans: readonly PlanOnPage[];
  /** Payments are switched on. */
  billing: boolean;
  /** What this person has: Basic, a pass with the agents, or all of it without a pass. Null without any. */
  owned: 'basic' | 'gold' | 'included' | null;
  /** This server records footprints, so they may be promised. */
  footprint: boolean;
  /** Agent paper trading is open, so it may be promised. */
  agentTrades: boolean;
}

const points = (key: IntelligencePlanKey, footprint: boolean, agentTrades: boolean): string[] =>
  key === 'basic' ? ['The Stage, the List and the record of every stock', ...(footprint ? ['Footprints for the F&O stocks'] : []), 'The market in motion', 'Every lesson of the Learning Hub']
    : key === 'gold' ? ['Everything in Basic', 'The agents, and what each one checked', ...(agentTrades ? ['Paper trading by an agent, inside limits you set'] : [])]
      : ['Everything in Gold', 'AI chat to write and test your own rules'];

/** What happens to the days somebody already has. Nothing is ever lost, and it says so. */
const days = (key: IntelligencePlanKey, owned: PlanCardsProps['owned']) =>
  owned === 'basic' && key === 'gold' ? 'Gold starts at once. Your Basic days wait and continue after Gold.'
    : owned === 'gold' && key === 'basic' ? 'These days start when the ones you have end.'
      : owned === key ? 'You have it now. These days are added after the ones you have.' : null;

/** Basic, Gold and Premium side by side: on the plans page, the page before buying and the front page. */
export function PlanCards({ plans, billing, owned, footprint, agentTrades }: PlanCardsProps) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-3" data-testid="intelligence-plan-cards">
      {plans.map((p) => {
        const word = p.name.replace('StartOva Intelligence ', '');
        const note = days(p.key, owned);
        const sold = p.state === 'on_sale';
        const included = owned === 'included' && p.key !== 'premium';
        return (
          <div key={p.id} data-testid={`plan-${p.key}`} data-state={p.state} className={cn('flex flex-col gap-1 rounded-card border border-border p-[18px]', p.key === 'gold' ? 'bg-accent-bg' : 'bg-card')}>
            <h3 className="flex items-center justify-between text-[16px] font-bold">{word}{owned === p.key && <Tag tone="accent">Yours</Tag>}</h3>
            <span className="text-[30px] font-bold leading-tight tabular-nums">{inr(p.perDayInr)} <span className="text-[14px] font-normal">a day</span></span>
            <span className="text-[13px]" data-testid="price-total">{inr(p.priceInr)} + GST for {p.days} days, paid once</span>
            <ul className="flex-1 pt-2 text-[14px]">{points(p.key, footprint, agentTrades).map((t) => <li key={t} className="border-t border-border py-1.5">{t}</li>)}</ul>
            {note && sold && <p className="text-[12px] text-muted">{note}</p>}
            {included ? <p className="mt-2 text-[14px] font-semibold">Included in the plan you have</p> : !sold || !billing ? <button type="button" disabled className={buttonClasses({ variant: 'outline', className: 'mt-2 w-full opacity-60' })}>{sold ? 'Unavailable' : 'Coming'}</button>
              : <UiLink href={`/checkout?item=${p.id}`} className={buttonClasses({ className: 'mt-2 w-full' })}>{owned === p.key ? `Add ${p.days} days` : owned === 'basic' ? 'Move up' : `Choose ${word}`}</UiLink>}
          </div>
        );
      })}
    </div>
  );
}
