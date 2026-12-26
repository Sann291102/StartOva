import { INTELLIGENCE_PASSES, inr, passDuration, passPerDayInr, type PassTerm } from '@startova/types';
import { Tag, UiLink, buttonClasses } from '@startova/ui';
import type { useCatalog } from '@/lib/query/useBilling';

const LOWEST = INTELLIGENCE_PASSES.reduce((a, b) => (passPerDayInr(b) < passPerDayInr(a) ? b : a)).id;

export interface PassCardsProps {
  passes: readonly PassTerm[];
  /** Why nothing here can be bought, in one or two words; null when it can. */
  word: string | null;
  testId: string;
  /** The word on the button that leads to the checkout. */
  action: string;
  catalog: ReturnType<typeof useCatalog>['data'] | null;
}

/** The passes with their prices: one card each, the same on the plans page and on the page before buying. */
export function PassCards({ passes, word, testId, action, catalog }: PassCardsProps) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(230px,100%),1fr))] gap-3" data-testid={testId}>
      {passes.map((p) => (
        <div key={p.id} data-testid={`pass-${p.id}`} className="flex flex-col gap-1 rounded-card border border-border bg-card p-[18px]">
          <h3 className="flex justify-between text-[14px] font-bold">{p.term}{p.id === LOWEST && <Tag tone="accent">Lowest per day</Tag>}</h3>
          <span className="text-[26px] font-bold leading-tight tabular-nums" data-testid="pass-price">{catalog?.items.find((i) => i.id === p.id)?.amountLabel ?? inr(p.priceInr)}</span>
          <span className="text-[12px] text-muted">+ GST</span>
          <span className="text-[12px]">{passDuration(p)}{p.days > 1 && `, about ${inr(passPerDayInr(p))} a day`}</span>
          {word ? <button type="button" disabled className={buttonClasses({ variant: 'outline', className: 'mt-2.5 w-full opacity-60' })}>{word}</button>
            : <UiLink href={`/checkout?item=${encodeURIComponent(p.id)}`} className={buttonClasses({ className: 'mt-2.5 w-full' })}>{action}</UiLink>}
        </div>
      ))}
    </div>
  );
}
