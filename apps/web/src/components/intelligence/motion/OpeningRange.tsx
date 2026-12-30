'use client';

import { useMemo, useState } from 'react';
import { SegmentedControl, SelectInput, cn } from '@startova/ui';
import { fmt } from '@/lib/format';
import { useAddress } from '@/lib/hooks/useAddress';
import { GROUPS, OPENING_CANDLES, clockOf, countGroups, eventsAt, groupAt, known, lanesOf, leftOut, type Group, type OpeningKey } from '@/lib/intelligence/motion/model';
import { OpeningPicture } from './OpeningPicture';
import { PlayerBar, usePlayer } from './player';
import { RangeChart } from './RangeChart';
import { Part, Symbol, type PictureProps } from './parts';

const LOOK: Record<Group, { word: string; colour: string }> = {
  up: { word: 'Above', colour: 'var(--green)' }, down: { word: 'Below', colour: 'var(--red)' }, back: { word: 'Came back', colour: 'var(--muted)' }, in: { word: 'Not left', colour: 'var(--border2)' },
};
const STATE: Record<Group, string> = { up: 'above its opening range', down: 'below its opening range', back: 'back inside its opening range', in: 'has not left its opening range' };

/** Board "Opening range" (30 December 2026): who closed outside the first minutes of the day, and who came back. */
export function OpeningRange({ data, priceOf, live, phone, dark, onOpen }: PictureProps) {
  const [params, set] = useAddress();
  const key: OpeningKey = params.get('opening') === '15' ? 'm15' : 'm30';
  const opening = OPENING_CANDLES[key];
  const end = data.asOf === null ? 0 : data.asOf + 1;
  const player = usePlayer(end);
  const { k } = player;
  const [only, setOnly] = useState<Group | null>(null);
  const { lanes, missing } = useMemo(() => lanesOf(data.stocks, key), [data.stocks, key]);
  const counts = countGroups(lanes, k);
  const events = eventsAt(lanes, k, 8, (l) => !only || groupAt(l.exits, k) === only);
  // The chart opens on the stock that changed side last at the newest candle, until a person chooses one.
  const asked = (params.get('stock') ?? '').toUpperCase();
  const first = useMemo(() => eventsAt(lanes, end, 1)[0]?.stock.symbol ?? lanes[0]?.symbol ?? '', [lanes, end]);
  const lane = lanes.find((l) => l.symbol === asked) ?? lanes.find((l) => l.symbol === first);
  const choose = (symbol: string) => set({ stock: symbol });

  const outside = counts.up + counts.down + counts.back;
  const measuring = k < opening;
  const gone = [leftOut(data.left), missing.length ? `No opening range: ${missing.length <= 4 ? missing.map((m) => `${m.symbol}, the ${m.at} candle is missing`).join('; ') : `${missing.length} stocks with a missing candle`}.` : null].filter(Boolean).join(' ');
  const price = lane ? known(lane.u, k) : null;
  const now = lane && price !== null ? lane.low + price * (lane.high - lane.low) : null;
  const exits = lane?.exits.filter((e) => e[0] < k) ?? [];

  return (
    <div data-testid="motion-opening" data-opening={opening * 5}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SegmentedControl label="Length of the opening range" value={key} onChange={(v) => set({ opening: v === 'm15' ? '15' : null })} options={[{ value: 'm30', label: 'First 30 minutes' }, { value: 'm15', label: 'First 15' }]} />
        <SelectInput aria-label="Stock of the chart" value={lane?.symbol ?? ''} onChange={(e) => choose(e.target.value)} className="!w-[170px]">{[...lanes].sort((a, b) => (a.symbol < b.symbol ? -1 : 1)).map((l) => <option key={l.symbol}>{l.symbol}</option>)}</SelectInput>
      </div>
      <p className="max-w-[110ch] pt-3 text-[15px]" data-testid="opening-line">
        {measuring
          ? `It is ${clockOf(k)}. The range is ready when the ${clockOf(opening - 1)} candle closes at ${clockOf(opening)}.`
          : `At ${clockOf(k)}, ${outside} of ${lanes.length} stocks have closed outside their first ${opening * 5} minutes. ${counts.back} of them ${counts.back === 1 ? 'is' : 'are'} back inside now.`}
        {gone && <span className="text-muted"> {gone}</span>}
      </p>
      <div role="group" aria-label="Show only" className="flex gap-1 pt-2.5">
        {GROUPS.map((g) => (
          <button key={g} type="button" data-testid={`opening-${g}`} data-count={counts[g]} aria-pressed={only === g} onClick={() => setOnly(only === g ? null : g)} style={{ flexGrow: Math.max(counts[g], lanes.length * 0.2) }} className={cn('flex min-w-0 basis-0 flex-col justify-start !bg-transparent pb-1 text-left !text-text transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[56px]', only && only !== g && 'opacity-45')}>
            <span aria-hidden="true" className="block h-2 rounded-full" style={{ background: LOOK[g].colour }} />
            <span className="block pt-1.5 text-[19px] font-bold leading-tight tabular-nums">{counts[g]}</span>
            <span className={cn('whitespace-nowrap text-[13px] max-[760px]:text-[12px]', only === g ? 'underline underline-offset-4' : 'text-muted')}>{LOOK[g].word}</span>
          </button>
        ))}
      </div>
      <OpeningPicture lanes={lanes} opening={opening} player={player} only={only} chosen={lane?.symbol ?? ''} onChoose={choose} priceOf={live ? priceOf : null} dark={dark} />
      <PlayerBar player={player} phone={phone} />
      <p className="max-w-[110ch] text-[13px] text-muted">Each lane is a stock. Its height is counted in opening ranges, so a calm and a restless stock can stand side by side.{live && ' The points follow the live price; the colour changes only when a five-minute candle closes outside or back inside.'} A range is left often and most stocks come back the same day: it describes the day and does not say what comes next.</p>
      <div className="grid gap-x-8 gap-y-5 pt-5 min-[1000px]:grid-cols-[minmax(0,1fr)_360px]">
        {lane && (
          <div className="min-w-0">
            <p className="flex flex-wrap items-baseline gap-x-3"><Symbol symbol={lane.symbol} name={lane.name} onOpen={onOpen} className="text-[16px]" /><span className="text-[13px] text-muted">{lane.sector}</span>{now !== null && <span className="text-[13px]">₹{fmt(now)}{measuring ? '' : `, ${STATE[groupAt(lane.exits, k)]}`}</span>}</p>
            <RangeChart symbol={lane.symbol} high={lane.high} low={lane.low} opening={opening} exits={lane.exits} k={k} phone={phone} />
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-x-4 gap-y-3 pt-2 text-[13px] [&_dd]:text-[14px] [&_dd]:font-semibold [&_dt]:text-muted" data-testid="opening-facts">
              <div><dt>High {lane.forming || measuring ? 'so far' : `at ${clockOf(opening)}`}</dt><dd>{measuring && !lane.forming ? '–' : `₹${fmt(lane.high)}`}</dd></div>
              <div><dt>Low {lane.forming || measuring ? 'so far' : `at ${clockOf(opening)}`}</dt><dd>{measuring && !lane.forming ? '–' : `₹${fmt(lane.low)}`}</dd></div>
              <div><dt>Size</dt><dd>{(((lane.high - lane.low) / lane.low) * 100).toFixed(2)}%</dd></div>
              <div><dt>Exit</dt><dd>{exits[0] ? `${clockOf(exits[0][0] + 1)}, ${exits[0][1] === 1 ? 'above' : 'below'}` : 'None yet'}</dd></div>
              <div><dt>Volume at the exit</dt><dd>{exits[0] && exits[0][2] !== null ? `${exits[0][2].toFixed(1)}× average candle` : '–'}</dd></div>
              <div><dt>Exits today</dt><dd>{exits.filter((e) => e[1] !== 0).length}</dd></div>
            </dl>
          </div>
        )}
        <Part title="What happened last" side="Volume">
          <p className="pb-1 text-muted">Newest first. On the right: the candle’s volume beside an average candle from earlier in the day.</p>
          {events.length === 0 && <p className="py-3 text-muted">Nothing has left yet.</p>}
          <ul data-testid="opening-events">
            {events.map(({ stock: s, exit: [slot, side, volume] }) => (
              <li key={`${s.symbol}${slot}`}>
                <button type="button" onClick={() => choose(s.symbol)} aria-current={s.symbol === lane?.symbol} className={cn('grid min-h-[38px] w-full grid-cols-[46px_minmax(0,1fr)_auto_46px] items-center gap-2.5 border-b border-border px-1 text-left hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]', s.symbol === lane?.symbol && 'bg-accent-bg')}>
                  <span className="text-muted tabular-nums">{clockOf(slot + 1)}</span><b className="truncate">{s.symbol}</b>
                  <span className={side === 1 ? 'text-up-text' : side === -1 ? 'text-down-text' : 'text-muted'}>{side === 1 ? 'Left, above' : side === -1 ? 'Left, below' : 'Came back'}</span>
                  <span className="text-right tabular-nums">{volume === null ? '–' : `${volume.toFixed(1)}×`}</span>
                </button>
              </li>
            ))}
          </ul>
        </Part>
      </div>
    </div>
  );
}
