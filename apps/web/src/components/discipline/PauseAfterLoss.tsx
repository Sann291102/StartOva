'use client';

import { useState } from 'react';
import { Button } from '@startova/ui';
import type { TradingRulesDto } from '@/lib/discipline';
import { PAUSES, pauseFrom, pauseText } from '@/lib/rules';
import { useDisciplineStore } from '@/lib/store/disciplineStore';
import { dayName } from './ChangingRules';
import { Rule } from './DisciplinePanel';

/**
 * How long nothing new can be opened after a losing trade. It is part of the
 * rules: a longer pause starts at once, a shorter one on the next trading day.
 */
export function PauseAfterLoss({ stored }: { stored: TradingRulesDto }) {
  const save = useDisciplineStore((s) => s.saveRules);
  const saving = useDisciplineStore((s) => s.submitting);
  const error = useDisciplineStore((s) => s.submitError);
  const { rules, next } = stored;
  const now = rules?.pauseMinutes ?? 0;
  const wanted = next?.pauseMinutes ?? now;
  const [typed, setTyped] = useState<string | null>(null);
  const value = typed ?? String(wanted);
  const minutes = pauseFrom(value);
  const waits = next && next.pauseMinutes !== now;

  return (
    <section className="flex flex-col gap-2.5 border-t border-border pt-4 text-[13px] text-text">
      <h2 className="text-[14px] font-semibold">Pause after a losing trade</h2>
      <p>After a trade that closed at a loss, no new position can be opened for this long, and no reason gets around it. You can always close what you hold.</p>
      {!rules ? <p className="text-muted">Set your rules first. The pause belongs to them.</p> : (
        <>
          <Rule title="How long do you want to wait?" own="Or type your own minutes" value={value} onChange={setTyped} wrong={minutes === null ? 'Whole minutes, up to 240.' : null} choices={PAUSES.map((m) => ({ label: pauseText(m), on: minutes === m, pick: String(m) }))} />
          <p role="status">Now: <b>{pauseText(now)}</b>.{waits && <> From {dayName(next.from)}: <b>{pauseText(next.pauseMinutes)}</b>.</>}</p>
          {error && <p role="alert" className="text-down-text">{error}</p>}
          <div>
            <Button disabled={saving || minutes === null || minutes === wanted} onClick={() => {
              if (minutes === null) return;
              // What waits for its day goes along, or this save would take it back.
              const { maxMinutes, maxTrades, maxLoss } = next ?? rules;
              void save({ maxMinutes, maxTrades, maxLoss, targetProfit: rules.targetProfit, pauseMinutes: minutes }).then(() => { if (!useDisciplineStore.getState().submitError) setTyped(null); });
            }}>{saving ? 'Saving…' : 'Save the pause'}</Button>
          </div>
        </>
      )}
    </section>
  );
}
