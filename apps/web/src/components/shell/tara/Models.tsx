'use client';

import { Button, cn } from '@startova/ui';
import { canPick, stateWords, type ModelRow, type useModelChoice } from '@/lib/assistant/modelChoice';

type Choice = ReturnType<typeof useModelChoice>;
const DOT = { works: 'bg-up', failed: 'bg-amber', untested: 'border border-accent', no_key: 'bg-flat', locked: 'bg-flat', ready: 'bg-up' } as const;

/** Who answers: the free one for everybody, the large models locked until the plan opens them. Admins see what is really known of each. */
export function Models({ choice, name, onDone }: { choice: Choice; name: string; onDone: () => void }) {
  const companies = Array.from(new Set(choice.models.map((m) => m.company)));
  const pick = (id: string | null) => { choice.choose(id); onDone(); };
  return (
    <div className="flex-1 overflow-auto p-3.5" data-testid="tara-models">
      <h3 className="text-[14px] font-bold">Who answers</h3>
      <p className="pb-2 pt-0.5 text-[12px] text-muted">{choice.locked ? 'The large models open with the Premium plan, which is coming. It is not on sale yet.' : `${name} sends your question, the chart and what she looks up to the company you choose.`}</p>
      <Row label="Automatic" words={choice.admin ? 'The first one of the shared list that answers' : `Free. ${name} picks the model`} on={!choice.chosen} onPick={() => pick(null)} />
      {companies.map((company) => {
        const rows = choice.models.filter((m) => m.company === company), missing = rows.every((m) => m.state === 'no_key');
        return (
          <section key={company} aria-label={company} className="pt-3">
            <h4 className="text-[12px] font-semibold text-muted">{company}</h4>
            {missing && choice.admin && <p className="pb-1 text-[12px] text-muted">Not connected. Fill in <code>{rows[0]!.key}</code> in the server’s settings and restart it.</p>}
            {rows.map((m) => <Row key={m.id} model={m} label={m.label} words={stateWords(m)} on={choice.chosen?.id === m.id} onPick={canPick(m) ? () => pick(m.id) : undefined} onCheck={!choice.admin || m.state === 'no_key' ? undefined : () => void choice.check(m.id)} checking={choice.checking === m.id} busy={choice.checking !== null} />)}
          </section>
        );
      })}
      {choice.admin && <p className="pt-3 text-[12px] text-muted">Check asks the model one short real question. That usually costs less than one US cent.</p>}
    </div>
  );
}

function Row({ model, label, words, on, onPick, onCheck, checking, busy }: { model?: ModelRow; label: string; words: string; on: boolean; onPick?: () => void; onCheck?: () => void; checking?: boolean; busy?: boolean }) {
  return (
    <div className={cn('flex items-center gap-2 border-b border-border', on && 'bg-hover')} data-testid="tara-model" data-model={model?.id ?? 'automatic'} data-state={model?.state ?? 'auto'}>
      <button type="button" aria-pressed={on} disabled={!onPick} onClick={onPick} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 px-1.5 text-left hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent disabled:cursor-default disabled:text-muted">
        <span aria-hidden="true" className={cn('h-[8px] w-[8px] shrink-0 rounded-full', model ? DOT[model.state] : 'bg-accent')} />
        <span className="min-w-0"><span className={cn('block', on && 'font-semibold text-accent')}>{label}</span><span className={cn('block text-[12px]', model?.state === 'failed' ? 'text-amber' : 'text-muted')} role="status">{checking ? 'Asking it…' : words}</span></span>
      </button>
      {onCheck && <Button size="sm" variant="outline" disabled={busy} onClick={onCheck} aria-label={`Check ${label}`}>Check</Button>}
    </div>
  );
}

/** The button at the bottom left, with the dot of the one that answers. */
export function ModelButton({ choice, open, onPress }: { choice: Choice; open: boolean; onPress: () => void }) {
  return (
    <button type="button" onClick={onPress} aria-expanded={open} aria-label={`Who answers: ${choice.chosen?.label ?? 'Automatic'}`} data-testid="tara-model-button" className="flex min-h-[28px] items-center gap-1.5 rounded-control border border-border2 px-2 text-[12px] hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">
      <span aria-hidden="true" className={cn('h-[7px] w-[7px] rounded-full', choice.chosen ? DOT[choice.chosen.state] : 'bg-accent')} />{choice.chosen?.label ?? 'Automatic'}
    </button>
  );
}
