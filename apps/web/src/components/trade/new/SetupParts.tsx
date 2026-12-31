import { cn } from '@startova/ui';
import { moment } from '@/lib/account/words';
import type { ProofItem, SetupStep } from '@/lib/trade/setup';

/** What a setup says in words, for places without a chart: this file must not import one. */
const WORD = { pass: 'Done', fail: 'Not met', not_assessed: 'Not seen' } as const;

export function Steps({ steps }: { steps: readonly SetupStep[] }) {
  return (
    <ol aria-label="Steps of the setup" className="text-[13px]">
      {steps.map((p) => (
        <li key={p.key} className="flex gap-3 border-b border-border py-2" data-step={p.key} data-result={p.result}>
          <span className={cn('mt-px w-[62px] shrink-0 text-[12px]', p.result === 'pass' ? 'text-up-text' : p.result === 'fail' ? 'text-down-text' : 'text-muted')}>{WORD[p.result]}</span>
          <span className="min-w-0 flex-1"><b className="font-semibold">{p.label}</b><span className="block text-muted">{p.text}</span></span>
          {p.at !== null && <span className="shrink-0 text-[12px] tabular-nums text-muted">{moment(new Date(p.at).toISOString())}</span>}
        </li>
      ))}
    </ol>
  );
}

const GROUPS = [['institutions_day', 'Institutions, end of day'], ['institutions_today', 'Institutions, today'], ['indicators', 'Indicators, support only']] as const;

/** Three kinds of proof, kept apart. A missing one says so and counts for nothing. */
export function Proof({ items, long, bare = false }: { items: readonly ProofItem[]; long: boolean; /** The place already names the group, and there is no side to agree with. */ bare?: boolean }) {
  if (items.length === 0) return null;
  return (
    <div data-testid="setup-proof">
      {GROUPS.map(([key, title]) => {
        const own = items.filter((i) => i.group === key);
        return own.length === 0 ? null : (
          <div key={key} className="pb-3">
            {!bare && <h3 className="pb-1 text-[13px] font-semibold">{title}</h3>}
            <ul className="text-[13px]">
              {own.map((i) => (
                <li key={i.key} className="border-b border-border py-1.5">
                  <span className="flex items-baseline justify-between gap-3"><span>{i.label}</span><span className={cn('shrink-0 text-[12px]', !i.available || !i.leans ? 'text-muted' : (i.leans === 'long') === long ? 'text-up-text' : 'text-down-text')}>{!i.available ? 'Not available' : !i.leans ? 'Neutral' : bare ? (i.leans === 'long' ? 'Buying side' : 'Selling side') : (i.leans === 'long') === long ? 'With it' : 'Against it'}</span></span>
                  {i.available && <span className="block text-[12px] text-muted">{i.text}{i.asOf && ` ${/T/.test(i.asOf) ? moment(i.asOf) : i.asOf}.`}</span>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
