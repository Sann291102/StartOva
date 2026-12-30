'use client';

import { useMemo } from 'react';
import { CANDLES, OPEN_ARC, angleOf, clockOf, eventsAt, groupAt, inRange, known, polar, type Exit, type MotionStock } from '@/lib/intelligence/motion/model';
import { PlayerBar, usePlayer } from './player';
import { Key, Part, Symbol, type PictureProps } from './parts';

const [CX, CY, R] = [390, 325, 172];
/** The longest arm: a stock two or more of its ranges away. */
const ARM = 66;
const p = (r: number, angle: number) => { const [x, y] = polar(r, angle); return `${(CX + x).toFixed(1)} ${(CY + y).toFixed(1)}`; };
const arc = (r: number, a: number, b: number) => `M${p(r, a)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${p(r, b)}`;

interface Leaver { symbol: string; name: string; exits: readonly Exit[]; first: Exit; angle: number; u: (number | null)[]; behind: boolean }

/** Stocks that left yesterday's range today, each at the candle that first closed outside. Those of one candle stand side by side inside it. */
function leaversOf(stocks: readonly MotionStock[]): { all: Leaver[]; of: number; day: string | null; adjusted: string[]; unknown: number } {
  const all: Omit<Leaver, 'angle'>[] = [];
  let [of, unknown] = [0, 0];
  let day: string | null = null;
  const adjusted: string[] = [];
  for (const s of stocks) {
    const b = s.before;
    if ('unavailable' in b) { if (b.unavailable === 'adjusted') adjusted.push(s.symbol); else unknown += 1; continue; }
    of += 1;
    if (!day || b.day > day) day = b.day;
    if (b.exits[0]) all.push({ symbol: s.symbol, name: s.name, exits: b.exits, first: b.exits[0], u: s.closes.map((c) => (c === null ? null : inRange(c, b))), behind: s.behind });
  }
  const by = new Map<string, Omit<Leaver, 'angle'>[]>();
  for (const l of all) { const key = `${l.first[0]}|${l.first[1]}`; by.set(key, [...(by.get(key) ?? []), l]); }
  const placed = Array.from(by.values()).flatMap((list) => {
    const [from, to] = [angleOf(list[0]!.first[0]), angleOf(list[0]!.first[0] + 1)];
    return list.sort((a, b) => (a.symbol < b.symbol ? -1 : 1)).map((l, i): Leaver => ({ ...l, angle: from + ((i + 0.5) / list.length) * (to - from) }));
  });
  return { all: placed.sort((a, b) => a.first[0] - b.first[0]), of, day, adjusted, unknown };
}

const dayWords = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Board "Markets-Clock": at which minute each stock left yesterday's range. */
export function Clock({ data, live, phone, onOpen }: PictureProps) {
  const player = usePlayer(data.asOf === null ? 0 : data.asOf + 1);
  const { k } = player;
  const { all, of, day, adjusted, unknown } = useMemo(() => leaversOf(data.stocks), [data.stocks]);
  const seen = all.filter((l) => l.first[0] < k);
  const groups = seen.map((l) => groupAt(l.exits, k));
  const [up, down, back] = (['up', 'down', 'back'] as const).map((g) => groups.filter((x) => x === g).length) as [number, number, number];
  const hand = angleOf(k);

  // The names of those furthest away, where they do not lie on each other.
  const named = useMemo(() => {
    /** Taken places: left, right and height. The middle of the dial and the words of the times are taken from the start. */
    const used: [number, number, number][] = [0, 1, 9, 21, 33, 45, 57, 69, 75].map((c): [number, number, number] => { const [x, y] = polar(300, angleOf(c)); return [x - 20, x + 20, y]; });
    for (let y = -56; y <= 56; y += 14) used.push([-60, 60, y]);
    const out = new Set<string>();
    const far = seen.map((l) => ({ l, u: known(l.u, k) ?? 0.5, g: groupAt(l.exits, k) })).filter(({ g }) => g !== 'back').sort((a, b) => Math.abs(b.u - 0.5) - Math.abs(a.u - 0.5));
    for (const { l, u, g } of far) {
      if (out.size >= 16) break;
      const end = armEnd(g === 'up' ? 1 : -1, u);
      const [x, y] = polar(end, l.angle);
      const long = 14 + l.symbol.length * 7.6;
      const [from, to] = (end > R ? x >= 0 : x < 0) ? [x, x + long] : [x - long, x];
      if (used.some(([a, b, h]) => from < b && to > a && Math.abs(h - y) < 14)) continue;
      used.push([from, to, y]);
      out.add(l.symbol);
    }
    return out;
  }, [seen, k]);

  if (of === 0) return <p className="py-10 text-[14px]" data-testid="clock-empty">The high and low of the day before are not known yet. The structure scan stores them with its first pass of the day.</p>;
  return (
    <div data-testid="motion-clock" data-of={of} data-left={seen.length}>
      <p className="max-w-[104ch] text-[13px] text-muted">The ring is the range of the day before{day && `, ${dayWords(day)}`}, and the day runs around it. A stock appears at the candle that first closed outside: outside the ring when it went above that day’s high, inside when it fell below its low. The longer the arm, the further it is {player.newest ? 'now' : 'at that moment'}.</p>
      <div className="grid gap-x-8 gap-y-5 pt-2 min-[1000px]:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <div className="overflow-x-auto">
            <svg viewBox="0 0 780 650" role="img" aria-label={`At ${clockOf(k)} ${up} stocks are above the high of the day before, ${down} below its low, and ${back} came back inside. The list says the same in words.`} className="mx-auto block w-full max-w-[820px] max-[760px]:min-w-[620px]" data-testid="clock-dial">
              <path d={arc(R, angleOf(0), angleOf(CANDLES))} fill="none" strokeWidth="10" strokeLinecap="round" stroke="var(--border)" />
              {k > 0 && <path d={arc(R, angleOf(0), hand)} fill="none" strokeWidth="10" strokeLinecap="round" stroke="var(--accent)" />}
              {[0, 1, 9, 21, 33, 45, 57, 69, 75].map((c) => {
                const [x, y] = polar(300, angleOf(c));
                return <g key={c}><path d={`M${p(R - 7, angleOf(c))}L${p(R + 7, angleOf(c))}`} stroke="var(--bg)" strokeWidth="2" /><text x={CX + x} y={CY + y + 4} textAnchor="middle" fontSize="12.5" fill="var(--muted)">{clockOf(c)}</text></g>;
              })}
              <text x={CX + polar(300, angleOf(0) + OPEN_ARC / 2)[0]} y={CY + polar(300, angleOf(0) + OPEN_ARC / 2)[1] + 4} textAnchor="middle" fontSize="12.5" fill="var(--text)">First candle</text>
              {seen.map((l) => {
                const u = known(l.u, k) ?? 0.5;
                const g = groupAt(l.exits, k);
                const colour = g === 'back' ? 'var(--muted)' : g === 'up' ? 'var(--green)' : 'var(--red)';
                const end = g === 'back' ? R + (l.first[1] === 1 ? 24 : -24) : armEnd(g === 'up' ? 1 : -1, u);
                const [x, y] = polar(end, l.angle);
                const outward = end > R;
                const right = outward ? x >= 0 : x < 0;
                return (
                  <g key={l.symbol} data-testid="clock-stock" data-symbol={l.symbol} data-group={g} opacity={l.behind ? 0.45 : 1} className="cursor-pointer" onClick={() => onOpen(l.symbol)}>
                    <title>{`${l.symbol}, left ${l.first[1] === 1 ? 'above the high' : 'below the low'} at ${clockOf(l.first[0] + 1)}${g === 'back' ? ', back inside now' : ''}`}</title>
                    <path d={`M${p(outward ? R + 7 : R - 7, l.angle)}L${p(end, l.angle)}`} stroke={colour} strokeWidth={g === 'back' ? 1 : 1.8} strokeDasharray={g === 'back' ? '3 3' : undefined} />
                    <circle cx={CX + x} cy={CY + y} r={g === 'back' ? 3.4 : 4.8} fill={g === 'back' ? 'var(--bg)' : colour} stroke={g === 'back' ? 'var(--muted)' : 'var(--bg)'} strokeWidth="1.4" />
                    {named.has(l.symbol) && <text x={CX + x + (right ? 9 : -9)} y={CY + y + 4} textAnchor={right ? 'start' : 'end'} fontSize="11.5" fontWeight="600" fill="var(--text)" stroke="var(--bg)" strokeWidth="3.5" paintOrder="stroke">{l.symbol}</text>}
                  </g>
                );
              })}
              <path d={`M${p(62, hand)}L${p(R + 90, hand)}`} stroke="var(--text)" strokeWidth="1.5" />
              {live && player.newest && <circle cx={CX + polar(R, hand)[0]} cy={CY + polar(R, hand)[1]} r="7" fill="none" stroke="var(--text)" strokeWidth="2" className="motion-beat" />}
              <circle cx={CX + polar(R, hand)[0]} cy={CY + polar(R, hand)[1]} r="7" fill="var(--text)" />
              <circle cx={CX} cy={CY} r="56" fill="var(--card)" stroke="var(--border2)" />
              <text x={CX} y={CY - 4} textAnchor="middle" fontSize="24" fontWeight="700" fill="var(--text)">{clockOf(k)}</text>
              <text x={CX} y={CY + 18} textAnchor="middle" fontSize="12.5" fill="var(--up-text)" data-testid="clock-up">{up} above</text>
              <text x={CX} y={CY + 35} textAnchor="middle" fontSize="12.5" fill="var(--down-text)" data-testid="clock-down">{down} below</text>
            </svg>
          </div>
          <PlayerBar player={player} phone={phone} />
          <div className="flex flex-wrap gap-x-5 gap-y-1"><Key colour="var(--green)">Above that day’s high</Key><Key colour="var(--red)">Below that day’s low</Key><Key colour="var(--muted)" hollow>Left and came back</Key></div>
        </div>
        <div className="flex flex-col gap-5">
          <Part title="Changed side last">
            {seen.length === 0 && <p className="text-muted">Nothing has left the range of the day before yet. This is common in the first minutes.</p>}
            <ul data-testid="clock-events">
              {eventsAt(all, k, 8).map(({ stock, exit: [slot, side] }) => (
                <li key={`${stock.symbol}${slot}`} className="grid min-h-[36px] grid-cols-[48px_1fr_auto] items-center gap-3 border-b border-border">
                  <span className="text-muted tabular-nums">{clockOf(slot + 1)}</span><Symbol symbol={stock.symbol} name={stock.name} onOpen={onOpen} />
                  <span className={side === 1 ? 'text-up-text' : side === -1 ? 'text-down-text' : 'text-muted'}>{side === 1 ? 'Above' : side === -1 ? 'Below' : 'Came back'}</span>
                </li>
              ))}
            </ul>
          </Part>
          <Part title="In numbers">
            <dl className="[&>div]:flex [&>div]:justify-between [&>div]:border-b [&>div]:border-border [&>div]:py-1.5 [&_dd]:font-semibold">
              <div><dt>Left the range so far</dt><dd data-testid="clock-left">{seen.length} of {of}</dd></div>
              <div><dt>Inside again now</dt><dd>{back}</dd></div>
              {unknown > 0 && <div><dt>Day before not known</dt><dd>{unknown}</dd></div>}
            </dl>
            {adjusted.length > 0 && <p className="pt-2 text-muted">{adjusted.join(', ')} {adjusted.length === 1 ? 'has' : 'have'} a new price basis since that day, such as a split, and {adjusted.length === 1 ? 'is' : 'are'} left out.</p>}
          </Part>
          <Part title="What it does not say"><p>Whether a stock goes on. Many come back the same day; the hollow points show them.</p></Part>
        </div>
      </div>
    </div>
  );
}

/** How far from the middle a stock stands, on the side it is on now. */
function armEnd(side: 1 | -1, u: number): number {
  const away = Math.min(1, Math.max(0, side === 1 ? u - 1 : -u) / 2);
  return side === 1 ? R + 22 + away * ARM : R - 22 - away * ARM;
}
