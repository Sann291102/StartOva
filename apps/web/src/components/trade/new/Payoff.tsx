'use client';

import { useId, useMemo } from 'react';
import { DataTable, Section, cn } from '@startova/ui';
import { inr } from '@/lib/format';
import { payoffAt, profileOf, type PayoffProfile } from '@/lib/learning/payoff';
import type { ResolvedLeg } from '@/lib/learning/types';
import { strikeText } from '@/lib/trade/address';

export interface PricedLeg { side: 'BUY' | 'SELL'; type: 'CE' | 'PE'; strike: number; price: number | null }

/** The result of these parts at expiry. Null while a price is missing: half a picture would be a wrong one. */
export function usePayoff(legs: readonly PricedLeg[], spot: number | null): PayoffProfile | null {
  const key = JSON.stringify(legs.map((l) => [l.side, l.type, l.strike, l.price]));
  return useMemo(() => {
    if (spot == null || legs.length === 0 || legs.some((l) => l.price == null)) return null;
    const resolved: ResolvedLeg[] = legs.map((l) => ({ action: l.side, kind: l.type, strike: '', strikeOffset: 0, ratio: 1, expiry: 'near', strikePrice: l.strike, premium: l.price! }));
    const strikes = Array.from(new Set(legs.map((l) => l.strike))).sort((a, b) => a - b);
    const gap = strikes.length > 1 ? Math.min(...strikes.slice(1).map((s, i) => s - strikes[i]!)) : spot * 0.005;
    return profileOf(resolved, spot, gap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, spot]);
}

/** Rupees with a sign. */
export const signed = (n: number) => (Math.round(n) === 0 ? '₹0' : `${n > 0 ? '+' : '−'}${inr(Math.abs(n))}`);
const W = 960;
const H = 300;

/**
 * The result at expiry as a picture and as a table (board "Trade-Strategy"). It
 * shows how a structure behaves; it says nothing about what to do.
 */
export function Payoff({ profile, name, symbol, lot, estimated, small, className }: { profile: PayoffProfile; name: string; symbol: string; lot: number | null; estimated: boolean; small?: boolean; className?: string }) {
  const id = useId();
  const size = lot ?? 1;
  const { points, legs, breakevens } = profile;
  const spot = points[Math.floor(points.length / 2)]!.price;
  const g = useMemo(() => {
    const low = points[0]!.price;
    const high = points[points.length - 1]!.price;
    const most = Math.max(...points.map((p) => Math.abs(p.pnl)), 1);
    const x = (p: number) => 10 + ((p - low) / (high - low)) * (W - 20);
    const y = (v: number) => H / 2 - (v / most) * (H / 2 - 34);
    // The kinks lie at the strikes, not at the sampled points.
    const at = Array.from(new Set([low, ...legs.map((l) => l.strikePrice).filter((s) => s > low && s < high), high])).sort((a, b) => a - b);
    const line = at.map((p) => `${x(p).toFixed(1)},${y(payoffAt(legs, p, spot)).toFixed(1)}`).join(' ');
    return { x, y, line, zero: y(0), low, high };
  }, [points, legs, spot]);
  const marks = Array.from(new Set([...legs.map((l) => l.strikePrice), ...breakevens])).filter((p) => p > g.low && p < g.high).sort((a, b) => a - b);
  const prices = Array.from(new Set([g.low, ...marks, g.high].map((p) => Math.round(p)))).sort((a, b) => a - b);
  // A price too near its neighbour moves to a second line, and is left out only when that is taken too.
  const apart = small ? 130 : 60;
  const ends = [-Infinity, -Infinity];
  const labels = marks.flatMap((p) => {
    const line = ends.findIndex((x) => g.x(p) - x > apart);
    if (line < 0) return [];
    ends[line] = g.x(p);
    return [{ p, line }];
  });
  const font = small ? 30 : 15;
  const deep = labels.some((l) => l.line === 1) ? font + 4 : 0;
  const best = profile.maxProfit;
  const worst = profile.maxLoss;
  const words = `Best case ${best === null ? 'without a fixed limit' : signed(best * size)}, worst case ${worst === null ? 'without a fixed limit' : signed(worst * size)}`;

  return (
    <div className={className}>
      <svg viewBox={`0 0 ${W} ${H + 24 + deep}`} className="w-full" role="img" aria-label={`Result of ${name} at expiry. ${words}.`}>
        <defs>
          <clipPath id={`${id}u`}><rect width={W} height={g.zero} /></clipPath>
          <clipPath id={`${id}d`}><rect y={g.zero} width={W} height={H - g.zero} /></clipPath>
        </defs>
        <polygon points={`10,${g.zero} ${g.line} ${W - 10},${g.zero}`} fill="var(--green-bg)" clipPath={`url(#${id}u)`} />
        <polygon points={`10,${g.zero} ${g.line} ${W - 10},${g.zero}`} fill="var(--red-bg)" clipPath={`url(#${id}d)`} />
        <line x1="10" x2={W - 10} y1={g.zero} y2={g.zero} stroke="var(--border2)" />
        {marks.map((p) => <line key={p} x1={g.x(p)} x2={g.x(p)} y1="14" y2={H - 6} stroke="var(--border2)" strokeDasharray="4 4" />)}
        <polyline points={g.line} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinejoin="round" />
        {labels.map(({ p, line }) => <text key={p} x={g.x(p)} y={H + 16 + line * (font + 4)} textAnchor="middle" fill="var(--muted)" fontSize={font}>{strikeText(Math.round(p))}</text>)}
        {!small && <><text x="14" y="18" fill="var(--text)" fontSize="15">Best case, {best === null ? 'no fixed limit' : signed(best * size)}</text><text x="14" y={H - 8} fill="var(--text)" fontSize="15">Worst case, {worst === null ? 'no fixed limit' : signed(worst * size)}</text></>}
      </svg>
      {!small && (
        <>
          <p className="pb-4 pt-1 text-center text-[13px] text-muted">{name} at expiry. {lot ? `For 1 lot of ${lot}.` : 'For one unit.'} Before charges.{estimated && ' Prices of the parts are estimated with a formula, not live.'}</p>
          <Section title="How it behaves by price">
            <DataTable caption={`Result by the price of ${symbol} at expiry`} rows={prices} rowKey={String} columns={[
              { key: 'price', label: `${symbol} at expiry`, cell: (p) => strikeText(p) },
              { key: 'result', label: 'Result', cell: (p) => { const v = payoffAt(legs, p, spot) * size; return <span className={cn(Math.round(v) > 0 ? 'text-up-text' : Math.round(v) < 0 ? 'text-down-text' : undefined)}>{signed(v)}</span>; } },
            ]} />
          </Section>
        </>
      )}
    </div>
  );
}
