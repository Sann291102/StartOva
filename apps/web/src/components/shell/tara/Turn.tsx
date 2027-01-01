'use client';

import { Button, TaraStar, cn } from '@startova/ui';
import type { AssistantTurn } from '@/lib/assistant/useAssistant';
import { evidenceWords } from '@/lib/assistant/evidence';

/**
 * One turn of the talk. The question is a bubble, the answer is plain text. A limit has a
 * border of its own, because it must not look like a failure. What an answer stands on is
 * one press away: the sources with their times, and what she did on the page.
 */
export function Turn({ turn, doing, tookOver, onConfirm, onCancel, onRetry }: { turn: AssistantTurn; doing?: string; tookOver?: boolean; onConfirm: () => void; onCancel: () => void; onRetry?: () => void }) {
  if (turn.role === 'user') return <p data-asked="" className="max-w-[85%] self-end whitespace-pre-wrap break-words rounded-[12px] rounded-br-[3px] bg-fill px-3 py-2 text-fill-on">{turn.text}</p>;
  // A screen reader gets the answer when it is there, not every step of the star.
  if (doing) return <p aria-hidden="true" data-testid="tara-doing" className="flex items-center gap-2 text-muted"><TaraStar size={18} />{doing}</p>;
  if (turn.thinking) return <p data-testid="tara-thinking" className="flex items-center gap-2 text-muted"><span className="motion-safe:animate-pulse"><TaraStar size={18} /></span>Reading the chart and the sources…</p>;

  const limit = turn.intent === 'refusal' || turn.fault, { evidence } = turn;
  const sources = evidence ? `${evidence.lines.length} ${evidence.lines.length === 1 ? 'source' : 'sources'}${evidence.agreement ? ` · ${evidence.agreement}` : ''}` : 'What I did';
  return (
    <div className="flex flex-col gap-1.5">
      <div className={cn('break-words leading-[1.55]', limit && 'rounded-[10px] border border-amber bg-amber-bg px-3 py-2')}>
        {turn.text.split('\n').map((line, i) => <p key={i} className={cn(line === '' && 'h-2', /^[•·]\s/.test(line) && 'pl-3 -indent-3', 'whitespace-pre-wrap')}>{bold(line)}</p>)}
        {turn.streaming && <span aria-hidden="true" className="ml-0.5 inline-block h-3.5 w-1.5 bg-fill align-middle motion-safe:animate-pulse" />}
      </div>
      {turn.answeredBy && !turn.streaming && <p data-testid="tara-answered-by" className="text-[12px] text-muted">{turn.answeredBy.label}, {turn.answeredBy.seconds} s, ${turn.answeredBy.costUsd.toFixed(4)}</p>}
      {turn.generatedBy && !turn.streaming && <p data-testid="tara-generated-by" className="text-[12px] text-muted">{generatedByWords(turn.generatedBy)}</p>}
      {!!turn.citations?.length && !turn.streaming && <p data-testid="tara-citations" className="text-[12px] text-muted">Cited: {turn.citations.map((c) => `${c.title} (${c.citation})`).join('; ')}</p>}
      {tookOver && <p className="text-[12px] text-muted">You moved the chart, so I finished at once.</p>}
      {(turn.fault === 'unreachable' || turn.fault === 'no-ai') && onRetry && <Button variant="outline" size="sm" className="self-start" onClick={onRetry}>Try again</Button>}

      {/* The plan is shown in full BEFORE anything runs (lib/assistant/safety.ts). */}
      {turn.pendingPlan && (
        <div className="rounded-card border border-amber bg-amber-bg p-[11px]">
          <b className="text-[12px] text-amber">Confirm before I run this</b>
          <ol className="flex flex-col gap-1 pb-2.5 pt-1.5">{turn.pendingPlan.steps.map((s, i) => <li key={s.id}>{i + 1}. {s.describe}</li>)}</ol>
          <div className="flex gap-2">
            <Button size="sm" onClick={onConfirm}>Yes, do it</Button>
            <Button size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
          </div>
        </div>
      )}

      {!turn.streaming && (evidence || !!turn.steps?.length) && (
        <details className="group text-[12px] text-muted">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-tag py-0.5 hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[36px] [&::-webkit-details-marker]:hidden">
            <span aria-hidden="true" className="inline-block text-accent transition-transform duration-micro group-open:rotate-90">›</span>{sources}
          </summary>
          {evidence ? (
            <ul className="flex flex-col gap-1 border-l border-border py-1 pl-3">
              {evidence.lines.map((l) => <li key={l.name} className="flex flex-wrap justify-between gap-x-3"><span className={cn(l.state !== 'missing' && 'text-text')}>{l.name}</span><span className={cn((l.state === 'old' || l.state === 'missing') && 'text-amber')}>{evidenceWords(l)}</span></li>)}
            </ul>
          ) : (
            <ul className="flex flex-col gap-0.5 border-l border-border py-1 pl-3">{turn.steps!.map((s, i) => <li key={i}>{s}</li>)}</ul>
          )}
        </details>
      )}
    </div>
  );
}

function generatedByWords(g: { kind: string; provider?: string; model?: string }): string {
  if (g.kind === 'cited-concept') return `Written from a cited concept${g.model ? ` · ${g.provider ?? 'model'} / ${g.model}` : ''}`;
  if (g.kind === 'model') return `Written by a language model${g.model ? ` · ${g.provider ?? 'model'} / ${g.model}` : ''}`;
  return 'Written by StartOva, not by a language model';
}

/** `**bold**` and nothing else: she writes plain text, and it is shown as text. */
function bold(line: string) {
  return line.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith('**') && p.endsWith('**') ? <strong key={i} className="font-bold">{p.slice(2, -2)}</strong> : <span key={i}>{p}</span>));
}
