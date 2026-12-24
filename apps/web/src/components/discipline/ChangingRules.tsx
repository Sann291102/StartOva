'use client';

import { useEffect, useState } from 'react';
import { Button } from '@startova/ui';
import { fetchRules, type TradingRulesDto } from '@/lib/discipline';
import { summary } from '@/lib/rules';
import { useDisciplineStore } from '@/lib/store/disciplineStore';

const day = (key: string) => new Date(`${key}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The saved rules, a looser set that waits for its day, and when a change starts (board "Limits-Every-Day"). */
export function ChangingRules() {
  const saved = useDisciplineStore((s) => s.saved);
  const open = useDisciplineStore((s) => s.openRules);
  const [stored, setStored] = useState<TradingRulesDto | null>(null);
  useEffect(() => {
    if (saved) return setStored(saved);
    let gone = false;
    fetchRules().then((r) => !gone && setStored(r)).catch(() => undefined);
    return () => { gone = true; };
  }, [saved]);
  const rules = stored?.rules;
  const next = stored?.next;
  return (
    <section className="flex flex-col gap-2.5 border-t border-border pt-4 text-[13px] text-text">
      <h2 className="text-[14px] font-semibold">Changing a rule</h2>
      {rules && <p>Every trading day: <b>{summary(rules)}</b>.</p>}
      {rules && next && <p role="status">From {day(next.from)}: <b>{summary({ ...rules, ...next })}</b>.</p>}
      <table className="w-full max-w-[1080px] text-left">
        <thead className="text-[12px] text-muted"><tr className="border-b border-border2">{['You make it', 'Example', 'It starts'].map((h) => <th key={h} scope="col" className="py-1.5 pr-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>
          <tr className="border-b border-border"><th scope="row" className="py-1.5 pr-3 font-normal">Stricter</th><td className="pr-3">10 trades to 5</td><td>At once</td></tr>
          <tr className="border-b border-border"><th scope="row" className="py-1.5 pr-3 font-normal">Looser</th><td className="pr-3">₹10,000 loss to ₹25,000</td><td>The next trading day, so a bad hour cannot move it</td></tr>
        </tbody>
      </table>
      <div><Button onClick={open}>{rules ? 'Change my rules' : 'Set my rules'}</Button></div>
    </section>
  );
}
