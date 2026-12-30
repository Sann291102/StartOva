'use client';

import { useMemo } from 'react';
import { CANDLES, clockOf, known, shareUp } from '@/lib/intelligence/motion/model';
import { PlayerBar, usePlayer } from './player';
import { Key, Move, Part, type PictureProps } from './parts';

const wave = (high: number, long: number, wide: number) => { let d = 'M0 0'; for (let x = 0; x < wide; x += long) d += `q${long / 4} ${-high} ${long / 2} 0t${long / 2} 0`; return `${d}V340H0z`; };
const DESK = { w: 900, h: 330, left: 46 };
const PHONE = { w: 358, h: 250, left: 38 };

/** Board "Markets-Tide": how much of the market stands above yesterday's close, as a level of water through the day. */
export function Tide({ data, priceOf, live, phone }: PictureProps) {
  const player = usePlayer(data.asOf === null ? 0 : data.asOf + 1);
  const { k } = player;
  const { counts, nifty } = data.tide;
  // Now it is counted from live prices, one by one; at an earlier moment from the closes of that candle.
  const nowCounts = useMemo((): [number, number, number] => {
    const c: [number, number, number] = [0, 0, 0];
    for (const s of data.stocks) { const p = priceOf(s.symbol); if (p !== undefined) c[p > s.previousClose ? 0 : p < s.previousClose ? 1 : 2] += 1; }
    return c;
  }, [data.stocks, priceOf]);
  const fromLive = live && player.newest && nowCounts[0] + nowCounts[1] + nowCounts[2] >= data.stocks.length * 0.9;
  const shown = fromLive ? nowCounts : counts[k - 1];
  const share = shareUp(shown);
  const f = phone ? PHONE : DESK;
  const x = (closed: number) => f.left + ((closed - 1) * (f.w - f.left - 8)) / (CANDLES - 1);
  const y = (v: number) => 14 + ((100 - v) / 100) * (f.h - 44);
  const shares = counts.map(shareUp);
  // The index has a scale of its own: only its shape is compared.
  const most = Math.max(0.25, ...(nifty ?? []).map((v) => Math.abs(v ?? 0)));
  const yi = (v: number) => 14 + (f.h - 44) * (0.5 - v / (2.3 * most));
  const line = (values: readonly (number | null)[], at: (v: number) => number) => { let pen = false; return values.slice(0, k).map((v, i) => { if (v === null) { pen = false; return ''; } const d = `${pen ? 'L' : 'M'}${x(i + 1).toFixed(1)} ${at(v).toFixed(1)}`; pen = true; return d; }).join(''); };
  const drawn = shares.slice(0, k).flatMap((v, i) => (v === null ? [] : [[x(i + 1), y(v)] as const]));
  const level = 320 - 3.1 * (share ?? 0);
  const moments = Array.from(new Set([Math.min(6, k), Math.round(k / 2), k])).filter((m) => m > 0 && shareUp(counts[m - 1]) !== null);

  return (
    <div data-testid="motion-tide" data-share={share === null ? '' : share.toFixed(1)}>
      <div className="flex flex-wrap items-start gap-x-9 gap-y-4 pt-1">
        <div className="w-[300px] max-w-full max-[760px]:mx-auto max-[760px]:w-[230px]">
          <svg viewBox="0 0 300 330" role="img" aria-label={share === null ? 'No level yet' : `${Math.round(share)} percent of the stocks are up at ${clockOf(k)}`} className="block w-full">
            <defs><clipPath id="tide-tank"><rect x="10" y="10" width="280" height="310" rx="26" /></clipPath></defs>
            <rect x="10" y="10" width="280" height="310" rx="26" fill="var(--card)" stroke="var(--border2)" strokeWidth="1.5" />
            <g clipPath="url(#tide-tank)">
              {share !== null && (
                <g style={{ transform: `translateY(${level.toFixed(1)}px)`, transition: 'transform .3s linear' }}>
                  <path className={live ? 'motion-wave slow' : undefined} d={wave(9, 120, 600)} fill="var(--live)" opacity=".28" />
                  <path className={live ? 'motion-wave' : undefined} d={wave(12, 120, 600)} fill="var(--live)" opacity=".42" />
                </g>
              )}
              {[25, 50, 75].map((v) => <line key={v} x1="10" x2={v === 50 ? 290 : 34} y1={320 - 3.1 * v} y2={320 - 3.1 * v} stroke={v === 50 ? 'var(--text)' : 'var(--muted)'} strokeDasharray={v === 50 ? '4 6' : undefined} opacity=".6" />)}
            </g>
            <text x="150" y="148" textAnchor="middle" fontSize="54" fontWeight="700" fill="var(--text)" stroke="var(--card)" strokeWidth="6" strokeOpacity=".5" paintOrder="stroke" data-testid="tide-share">{share === null ? '–' : `${Math.round(share)}%`}</text>
            <text x="150" y="176" textAnchor="middle" fontSize="15" fill="var(--text)">of the stocks are up</text>
          </svg>
          {shown && <p className="flex justify-between pt-2 text-[13px]" data-testid="tide-counts"><span className="text-up-text">{shown[0]} up</span><span className="text-down-text">{shown[1]} down</span><span className="text-muted">{shown[2]} unchanged</span></p>}
        </div>
        <div className="min-w-0 flex-[999_1_520px]">
          <svg viewBox={`0 0 ${f.w} ${f.h}`} role="img" aria-label={`Share of rising stocks${nifty ? ' and NIFTY 50' : ''} from 09:20 to ${clockOf(k)}`} className="block w-full" data-testid="tide-line">
            {[0, 25, 50, 75, 100].map((v) => <g key={v}><line x1={f.left} x2={f.w - 8} y1={y(v)} y2={y(v)} stroke={v === 50 ? 'var(--border2)' : 'var(--border)'} strokeDasharray={v === 50 ? undefined : '3 7'} /><text x={f.left - 8} y={y(v) + 4} textAnchor="end" fontSize="12" fill="var(--muted)">{v}%</text></g>)}
            {drawn.length > 1 && <path d={`M${drawn[0]![0].toFixed(1)} ${y(0)}${drawn.map(([a, b]) => `L${a.toFixed(1)} ${b.toFixed(1)}`).join('')}L${drawn[drawn.length - 1]![0].toFixed(1)} ${y(0)}z`} fill="var(--live)" opacity=".16" />}
            <path d={line(shares, y)} fill="none" stroke="var(--live)" strokeWidth="2.4" strokeLinejoin="round" />
            {nifty && <path d={line(nifty, yi)} fill="none" stroke="var(--accent)" strokeWidth="1.8" strokeDasharray="6 4" data-testid="tide-nifty" />}
            {(phone ? [0, 36, 72] : [0, 18, 36, 54, 72]).map((c) => <text key={c} x={Math.max(f.left, x(c))} y={f.h - 6} fontSize="12" fill="var(--muted)">{clockOf(c)}</text>)}
          </svg>
          <div className="flex flex-wrap gap-x-5 gap-y-1 pt-1"><Key colour="var(--live)">Share of stocks that are up</Key>{nifty ? <Key colour="var(--accent)">NIFTY 50, on its own scale</Key> : <span className="text-[13px] text-muted">NIFTY 50 was not read today.</span>}</div>
          <PlayerBar player={player} phone={phone} />
          <p className="text-[13px] text-muted">{fromLive ? 'The level is counted from live prices. The line grows with every five-minute candle.' : `Counted from the closes of the candle that ended at ${clockOf(k)}.`}</p>
        </div>
      </div>
      <div className="grid gap-x-8 gap-y-5 pt-6 min-[900px]:grid-cols-2">
        <Part title="Why watch the tide"><p>An index can rise because of a few large companies while most stocks fall. When the two lines part, the index does not speak for the whole market. The stocks here are the {data.stocks.length} F&amp;O stocks, each counted once.</p></Part>
        <Part title={player.newest ? 'The day in a few moments' : `Until ${clockOf(k)}`}>
          <table className="w-full text-left">
            <thead><tr className="text-muted"><th className="py-1 font-normal">Time</th><th className="py-1 text-right font-normal">Stocks up</th><th className="py-1 text-right font-normal">NIFTY 50</th></tr></thead>
            <tbody>{moments.map((m) => { const v = nifty ? known(nifty, m) : null; return <tr key={m} className="border-t border-border"><td className="py-1.5 tabular-nums">{clockOf(m)}</td><td className="py-1.5 text-right tabular-nums">{Math.round(shareUp(counts[m - 1])!)}%</td><td className="py-1.5 text-right">{v === null ? '–' : <Move value={v} />}</td></tr>; })}</tbody>
          </table>
        </Part>
      </div>
    </div>
  );
}
