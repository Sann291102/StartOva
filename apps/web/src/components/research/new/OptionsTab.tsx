'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { DataTable, Section, SegmentedControl, UiLink } from '@startova/ui';
import { tradeHref } from '@/components/markets/StockName';
import { compactIndian, sessionDate, signedIndian, strikeLabel, useOptionsPositioning, type LadderStrike, type OptionsPositioning, type PositioningSession } from '@/lib/research/options';
import { Missing, Part, Rows } from './Part';

const CALL = 'var(--fill)';
const PUT = 'var(--brand-to)';

/** Board "Research-Options": where open interest sits after the last close. */
export function OptionsTab({ symbol }: { symbol: string }) {
  const q = useOptionsPositioning(symbol);
  return <Part query={q} what="The option figures" height={420}>{(d) => <Positions data={d} symbol={symbol} />}</Part>;
}

export function Positions({ data, symbol }: { data: OptionsPositioning; symbol: string }) {
  const l = data.latest;
  const spot = l.spot;
  const near = spot === null || !l.strikes.length ? null : l.strikes.reduce((a, b) => (Math.abs(b.strike - spot) < Math.abs(a.strike - spot) ? b : a)).strike;
  const figure = (label: string, value: string | null, missing: string, id: string) => (
    <div data-testid={id}><dt className="text-[12px] text-muted">{label}</dt><dd className="text-[22px] font-bold tabular-nums">{value ?? <span className="text-[14px] font-normal text-muted">{missing}</span>}</dd></div>
  );
  const moved = (now: number, before: number | null) => (before === null ? 'change not published' : `${signedIndian(now - before)} on the day`);
  return (
    <div data-testid="research-options">
      <p className="text-[12px] text-muted" data-testid="options-as-of">Close of {sessionDate(l.tradingDate)}: open interest and volume as Dhan’s option chain reported them. The ratio and max pain are worked out from them. It shows where open interest sits, not what to trade.</p>
      <dl className="grid grid-cols-4 gap-6 border-b border-border py-3 max-[760px]:grid-cols-2">
        {figure('Put/call ratio, open interest', l.pcrOi === null ? null : l.pcrOi.toFixed(2), 'No call interest', 'options-pcr-oi')}
        {figure('Put/call ratio, volume', l.pcrVolume === null ? null : l.pcrVolume.toFixed(2), 'No call volume', 'options-pcr-volume')}
        {figure('Max pain', l.maxPain === null ? null : strikeLabel(l.maxPain), 'No open interest', 'options-max-pain')}
        {figure('Expiry', sessionDate(l.expiry), '', 'options-expiry')}
      </dl>
      <div className="mt-4 grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-8 max-[1100px]:grid-cols-1">
        <div>
          <Section title="Open interest by strike" meta={`The ${l.strikes.length} strikes nearest the price`} divider={false} actions={<Key />}>
            {l.strikes.length ? <Strikes strikes={l.strikes} near={near} /> : <p className="text-[13px] text-muted">No strikes were stored.</p>}
          </Section>
          <p className="pt-2 text-[12px] text-muted">Whole chain, {l.strikeCount} strikes: calls {compactIndian(l.totalCallOi)} ({moved(l.totalCallOi, l.prevCallOi)}), puts {compactIndian(l.totalPutOi)} ({moved(l.totalPutOi, l.prevPutOi)}).{spot !== null && ` Price at the read ${strikeLabel(spot)}.`}</p>
        </div>
        <Section title="Table" divider={false} actions={<UiLink href={tradeHref(symbol)} className="text-[12px] text-accent hover:underline">Live chain</UiLink>}>
          <div data-testid="options-strike-table">
            <DataTable<LadderStrike> caption="Open interest and volume by strike" rows={l.strikes} rowKey={(s) => String(s.strike)} selectedKey={near === null ? null : String(near)} maxHeight={420} columns={[
              { key: 'strike', label: 'Strike', cell: (s) => strikeLabel(s.strike) },
              { key: 'callOi', label: 'Call OI', cell: (s) => compactIndian(s.callOi) },
              { key: 'putOi', label: 'Put OI', cell: (s) => compactIndian(s.putOi) },
              { key: 'callVolume', label: 'Call vol', cell: (s) => compactIndian(s.callVolume) },
              { key: 'putVolume', label: 'Put vol', cell: (s) => compactIndian(s.putVolume) },
            ]} />
          </div>
        </Section>
      </div>
      <Ratio history={data.history} />
    </div>
  );
}

const Key = () => <span className="flex gap-4 text-[12px]">{[['Calls', CALL], ['Puts', PUT]].map(([t, c]) => <span key={t} className="flex items-center gap-1.5"><span aria-hidden="true" className="h-3 w-3" style={{ background: c }} />{t}</span>)}</span>;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  useLayoutEffect(() => {
    if (ref.current?.clientWidth) setWidth(ref.current.clientWidth);
    const watch = new ResizeObserver(([e]) => e && e.contentRect.width > 0 && setWidth(e.contentRect.width));
    watch.observe(ref.current!);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Two bars for each strike on one scale. The numbers are in the table beside it. */
function Strikes({ strikes, near }: { strikes: readonly LadderStrike[]; near: number | null }) {
  const [ref, width] = useWidth();
  const top = Math.max(1, ...strikes.flatMap((s) => [s.callOi, s.putOi]));
  const step = width / strikes.length;
  const bar = Math.min(38, step * 0.36);
  const every = Math.ceil(52 / step);
  return (
    <div ref={ref} data-testid="options-strike-chart">
      <svg width={width} height={270} role="img" aria-label={`Open interest of calls and puts at ${strikes.length} strikes, in the table beside it`}>
        {strikes.map((s, i) => {
          const x = i * step + step / 2;
          const h = (n: number) => (n / top) * 232;
          return (
            <g key={s.strike} data-strike={s.strike}>
              <title>{`${strikeLabel(s.strike)}: calls ${compactIndian(s.callOi)}, puts ${compactIndian(s.putOi)}`}</title>
              <rect x={i * step} y={0} width={step} height={270} fill="transparent" />
              <rect x={x - bar - 1} y={240 - h(s.callOi)} width={bar} height={h(s.callOi)} fill={CALL} />
              <rect x={x + 1} y={240 - h(s.putOi)} width={bar} height={h(s.putOi)} fill={PUT} />
              {(i % every === 0 || s.strike === near) && <text x={x} y={261} textAnchor="middle" className={s.strike === near ? 'fill-text text-[12px] font-bold' : 'fill-muted text-[12px]'}>{strikeLabel(s.strike)}</text>}
            </g>
          );
        })}
        <line x1={0} x2={width} y1={240} y2={240} className="stroke-border2" />
      </svg>
    </div>
  );
}

/** The ratio over the stored sessions. A day without one is a gap; a new expiry starts a new line. */
function Ratio({ history }: { history: readonly PositioningSession[] }) {
  const [table, setTable] = useState(false);
  const [ref, width] = useWidth();
  const values = history.flatMap((h) => (h.pcrOi === null ? [] : [h.pcrOi]));
  const enough = values.length > 1;
  const [low, high] = [Math.min(...values), Math.max(...values)];
  const x = (i: number) => (i / Math.max(1, history.length - 1)) * width;
  const y = (v: number) => 84 - ((v - low) / Math.max(high - low, 1e-9)) * 74;
  let path = '';
  const rolls: number[] = [];
  history.forEach((h, i) => {
    const before = history[i - 1];
    if (before && before.expiry !== h.expiry) rolls.push(i);
    if (h.pcrOi !== null) path += `${before && before.pcrOi !== null && before.expiry === h.expiry ? 'L' : 'M'}${x(i).toFixed(1)} ${y(h.pcrOi).toFixed(1)}`;
  });
  return (
    <Section title="Put/call ratio, by session" meta={enough ? 'Dashed where the expiry changes' : undefined} className="mt-5" actions={enough && <SegmentedControl label="Show as" value={table ? 'table' : 'line'} onChange={(v) => setTable(v === 'table')} options={[{ value: 'line', label: 'Line' }, { value: 'table', label: 'Table' }]} />}>
      <div ref={ref}>
        {!enough ? <p className="text-[13px] text-muted">One session is stored on each trading day. The line begins with the second.</p> : table ? (
          <Rows caption="Put/call ratio by session" head={['Session', 'Expiry', 'Open interest', 'Volume', 'Max pain']} rows={[...history].reverse().map((h) => ({ key: h.tradingDate, cells: [sessionDate(h.tradingDate), sessionDate(h.expiry), h.pcrOi?.toFixed(2) ?? <Missing key="o" />, h.pcrVolume?.toFixed(2) ?? <Missing key="v" />, h.maxPain === null ? <Missing key="m" /> : strikeLabel(h.maxPain)] }))} />
        ) : (
          <>
            <svg width={width} height={92} role="img" aria-label={`Put/call ratio of ${values.length} sessions, between ${low.toFixed(2)} and ${high.toFixed(2)}`} className="overflow-visible">
              {rolls.map((i) => <line key={i} x1={(x(i) + x(i - 1)) / 2} x2={(x(i) + x(i - 1)) / 2} y1={0} y2={92} className="stroke-border2" strokeDasharray="3 3" />)}
              <path d={path} fill="none" className="stroke-accent" strokeWidth={1.8} strokeLinecap="round" />
            </svg>
            <p className="flex justify-between text-[12px] text-muted"><span>{sessionDate(history[0]!.tradingDate)}</span><span>{low.toFixed(2)} to {high.toFixed(2)}</span><span>{sessionDate(history[history.length - 1]!.tradingDate)}</span></p>
          </>
        )}
      </div>
    </Section>
  );
}
