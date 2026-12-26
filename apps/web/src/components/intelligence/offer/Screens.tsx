import { useMemo, type ReactNode } from 'react';
import { Change, DataTable, Tag, cn, type DataColumn } from '@startova/ui';
import { LISTED, MORNING, MORNING_MARKS, PASS, REPORTS, SAMPLE_COUNT, SAMPLE_MARKET, SAMPLE_SYMBOL } from '@/lib/intelligence/offer/sample';
import { CHECK_WORDS, QUESTIONS, marksOf } from '@/lib/intelligence/stage/checks';
import { dayOf } from '@/lib/intelligence/stage/day';
import { barY, gather, linePath, pathThrough, scaleOf, type Frame } from '@/lib/intelligence/stage/draw';
import { slotLabel, type StageStock } from '@/lib/intelligence/stage/model';
import { Marks, Spark } from '../new/Stage';
import { BIG, Candles, PAD, Plot, candles } from './draw';

const DAY = dayOf(SAMPLE_MARKET, false);
const END = DAY.moment(DAY.last);
const named = (symbol: string) => SAMPLE_MARKET.find((s) => s.symbol === symbol)!;

function Screen({ id, name, text, more, children }: { id: string; name: string; text: string; more: string; children: ReactNode }) {
  return (
    <article id={id} aria-label={name} className="grid scroll-mt-24 grid-cols-[270px_minmax(0,1fr)] items-start gap-8 max-[1000px]:grid-cols-1 max-[1000px]:gap-4">
      <div><h3 className="text-[21px] font-bold">{name}</h3><p className="pt-1.5 text-[15px] text-muted">{text}</p><p className="pt-2.5 text-[15px]">{more}</p></div>
      <div data-stage="light" className="stage min-w-0 rounded-[8px] p-4">{children}</div>
    </article>
  );
}

const FRAME: Frame = { w: 420, h: 330, left: 0, x0: 6, x1: 366, barX: 420, barW: 0, top: 0, bottom: 330, stripY: 330, stripH: 0 };
const SHOWN = [LISTED[0]!, LISTED[1]!, LISTED[4]!, LISTED[5]!] as const;

function StagePicture() {
  const p = useMemo(() => {
    const s = scaleOf(DAY, FRAME);
    const of = END.order.length;
    const lines = { up: '', down: '' };
    const curves = { up: '', down: '' };
    END.order.forEach((i, n) => {
      const side = DAY.stocks[i]!.pct >= 0 ? 'up' : 'down';
      lines[side] += linePath(DAY, i, s, FRAME);
      curves[side] += gather(FRAME, s.y(DAY.stocks[i]!.pct), barY(FRAME, n, of));
    });
    const middle = pathThrough(Array.from({ length: DAY.last + 1 }, (_, k) => DAY.moment(k).middle), s, FRAME);
    const to = SHOWN.map((name, n) => { const from = barY(FRAME, END.place[DAY.stocks.indexOf(named(name))]!, of); const at = n * 84 + 39; return `M0 ${from}C32 ${from} 32 ${at} 64 ${at}`; });
    return { lines, curves, middle, to };
  }, []);
  return (
    <>
      <div className="grid h-[330px] grid-cols-[minmax(0,1fr)_46px_64px_minmax(0,1.05fr)] max-[760px]:h-auto max-[760px]:grid-cols-[minmax(0,1fr)_46px]">
        <Plot w={420} h={330} label={`Sample picture: one line for each of ${SAMPLE_COUNT} stocks. ${END.up} end above yesterday’s close and ${END.down} below.`} className="h-[330px] border-b-0 max-[760px]:h-[230px]">
          {(['up', 'down'] as const).map((side) => <g key={side} fill="none" stroke={side === 'up' ? 'var(--green)' : 'var(--red)'} strokeWidth="1"><path d={p.lines[side]} opacity=".38" vectorEffect="non-scaling-stroke" /><path d={p.curves[side]} opacity=".3" vectorEffect="non-scaling-stroke" /></g>)}
          <path d={p.middle} fill="none" stroke="var(--bg)" strokeWidth="7" vectorEffect="non-scaling-stroke" />
          <path d={p.middle} fill="none" stroke="var(--text)" strokeWidth="3" vectorEffect="non-scaling-stroke" />
        </Plot>
        <div className="flex flex-col text-center text-[13px] leading-tight text-bg">
          <div className="grid content-center bg-up" style={{ flexGrow: END.up, flexBasis: 0 }}><b className="text-[18px]">{END.up}</b>up</div>
          <div className="grid content-center bg-down" style={{ flexGrow: END.down, flexBasis: 0 }}><b className="text-[18px]">{END.down}</b>down</div>
        </div>
        <svg width="64" height="330" viewBox="0 0 64 330" aria-hidden="true" className="max-[760px]:hidden">{p.to.map((d, n) => <path key={d} d={d} fill="none" stroke={n < 2 ? 'var(--green)' : 'var(--red)'} strokeWidth="1.6" />)}</svg>
        <div className="grid grid-rows-[repeat(4,minmax(74px,1fr))] gap-1.5 max-[760px]:col-span-2 max-[760px]:pt-3">
          {SHOWN.map((name, n) => {
            const s = named(name);
            return <div key={name} className={cn('grid grid-cols-[124px_minmax(0,1fr)] items-center gap-2.5 px-2.5 py-1', n < 2 ? 'bg-up-bg' : 'bg-down-bg')}><div className="leading-snug"><b className="block text-[14px]">{name}</b><Change value={s.pct} className="text-[16px] font-bold" /><span className="block text-[12px]">{s.state ?? 'No setup now'}</span></div><div className="h-[50px] bg-card"><Spark stock={s} className="h-full w-full" /></div></div>;
          })}
        </div>
      </div>
      <p className="pt-2.5 text-[12px] text-muted">Sample data. The bold line is the middle stock.</p>
    </>
  );
}

function StockPicture() {
  const own = named(SAMPLE_SYMBOL);
  const groups = marksOf(own.marks)!;
  const high = Math.max(...MORNING.map((c) => c[1])) + 1.5;
  const low = Math.min(...MORNING.map((c) => c[2])) - 0.15;
  const x = (i: number) => (i + 0.5) * (780 / MORNING.length);
  const y = (v: number) => ((high - v) / (high - low)) * 300;
  const at = MORNING_MARKS.map((m, n) => ({ ...m, top: 6 + (MORNING_MARKS.length - 1 - n) * 30 }));
  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-3 pb-2"><b className="text-[17px]">{own.symbol}</b><Change value={own.pct} className="font-bold" /><span className="text-[14px] text-muted">{own.state}</span><Tag className="ml-auto">Sample data</Tag></p>
      <div className="grid grid-cols-[minmax(0,1fr)_250px] gap-[22px] max-[1000px]:grid-cols-1">
        <Plot w={780} h={300} label={`Sample morning in 5-minute candles. ${MORNING_MARKS.map((m) => `${m.name} at ${slotLabel(m.candle)}`).join('. ')}.`} className="h-[300px] max-[760px]:h-[250px]"
          words={at.map((m) => <span key={m.name} style={{ top: m.top, right: `${(100 - ((m.candle + 1) / MORNING.length) * 100).toFixed(1)}%` }} className="absolute whitespace-nowrap rounded-tag bg-accent-bg px-1.5 text-[13px] text-text">{m.name} {slotLabel(m.candle)}</span>)}>
          <path d={`M0 ${y(0)}H780`} stroke="var(--text)" vectorEffect="non-scaling-stroke" />
          {at.map((m) => <path key={m.name} d={`M${x(m.candle)} ${m.top + 20}V${y(MORNING[m.candle]![1]) - 3}`} stroke="var(--accent)" vectorEffect="non-scaling-stroke" />)}
          <Candles d={candles(MORNING, x, y, 11)} />
        </Plot>
        <div className="text-[13px] leading-snug">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><b className="whitespace-nowrap text-[16px]">{own.checks!.held} of {own.checks!.of} checks hold</b><svg width="108" height="8" viewBox="0 0 108 8" aria-hidden="true"><Marks groups={groups} x={0} y={0} colour="var(--green)" /></svg></p>
          {QUESTIONS.map((q, i) => {
            const no = q.keys.filter((_, k) => groups[i]![k] !== 'pass');
            return <div key={q.title} className="pt-2"><b className="font-semibold">{q.title}</b><p className="text-muted">{q.keys.length - no.length} of {q.keys.length} hold</p>{no.map((k) => <p key={k} className="text-down-text">{CHECK_WORDS[k]}: no</p>)}</div>;
          })}
          <p className="mt-3 border-t border-border pt-2.5"><b>Moves it on:</b> price comes back to the setup.</p>
          <p className="pt-1"><b>Ends it:</b> a candle closes beyond its far side.</p>
        </div>
      </div>
    </>
  );
}

const COLUMNS: DataColumn<StageStock>[] = [
  { key: 'place', label: 'Place', align: 'left', width: '66px', hideOnPhone: true, sortBy: (s) => -END.place[DAY.stocks.indexOf(s)]!, cell: (s) => END.place[DAY.stocks.indexOf(s)]! + 1 },
  { key: 'stock', label: 'Stock', align: 'left', sortBy: (s) => s.symbol, cell: (s) => <b className="font-semibold">{s.symbol}</b> },
  { key: 'day', label: 'The day', align: 'left', width: '132px', hideOnPhone: true, cell: (s) => <Spark stock={s} className="h-5 w-[116px]" /> },
  { key: 'move', label: 'Move', sortBy: (s) => s.pct, cell: (s) => <Change value={s.pct} /> },
  { key: 'usual', label: 'Vs usual', hideOnPhone: true, sortBy: (s) => s.volumeRatio, cell: (s) => `${s.volumeRatio!.toFixed(1)}x` },
  { key: 'setup', label: 'Setup', align: 'left', sortBy: (s) => s.state, cell: (s) => s.state ?? <span className="text-muted">No setup now</span> },
  { key: 'checks', label: 'Checks', align: 'left', hideOnPhone: true, sortBy: (s) => s.checks?.held, cell: (s) => s.checks && <span className="flex items-center gap-2.5"><svg width="108" height="8" viewBox="0 0 108 8" aria-hidden="true"><Marks groups={marksOf(s.marks)!} x={0} y={0} colour={s.pct < 0 ? 'var(--red)' : 'var(--green)'} /></svg>{s.checks.held} of {s.checks.of}</span> },
  { key: 'sector', label: 'Sector', align: 'left', hideOnPhone: true, sortBy: (s) => s.sector, cell: (s) => s.sector },
];

function PassPicture() {
  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-3"><b className="text-[17px]">{SAMPLE_COUNT} symbols went in, {PASS[5]!.count} records are open</b><Tag className="ml-auto">Sample data</Tag></p>
      <ol className="grid grid-cols-8 pt-2.5 max-[1000px]:grid-cols-4 max-[760px]:grid-cols-2">
        {PASS.map((p) => (
          <li key={p.name} className="border-t-[3px] border-border2 pr-2 pt-2 text-[13px] leading-snug">
            <span className="block min-h-[36px]">{p.name}</span><b className="block text-[22px] leading-tight tabular-nums">{p.count}</b><span className="text-[12px] text-muted">{p.unit}</span>
            <span aria-hidden="true" className="flex h-[92px] items-center max-[760px]:h-3"><span className="block w-[70%] bg-accent opacity-75" style={{ height: `${Math.max(3, Math.round((p.count / SAMPLE_COUNT) * 96))}%` }} /></span>
          </li>
        ))}
      </ol>
      <ul className="pt-2 text-[13px]">{REPORTS.map(([who, said]) => <li key={who} className="grid grid-cols-[46px_minmax(0,1fr)] border-t border-border py-[7px]"><span className="text-muted">{slotLabel(MORNING.length - 1)}</span><span><b>{who}</b> {said}</span></li>)}</ul>
    </>
  );
}

/** The other screens a pass opens, each as a sample of itself. */
export function Screens({ others }: { others: string }) {
  return (
    <section aria-label={others} className={cn(PAD, 'flex flex-col gap-11 py-10')}>
      <h2 className={cn(BIG, '-mb-4')}>{others}</h2>
      <Screen id="stage" name="Stage" text="Open it first. Every line is one stock since yesterday’s close. They gather into a bar that counts who is up and who is down, and curves lead to the strongest and the weakest." more="Drag back to any moment of the day, or press Play the day."><StagePicture /></Screen>
      <Screen id="stock" name="One stock" text="Press any stock to open its record. Its day in 5-minute candles, with a mark at the moment each thing happened, beside ten checks in plain words." more="It also says what would move the record on and what would end it. Pin up to 20 stocks to your watch."><StockPicture /></Screen>
      <article id="list" aria-label="List" className="scroll-mt-24">
        <div className="flex flex-wrap items-baseline gap-x-[18px] gap-y-1 pb-3.5"><h3 className="text-[21px] font-bold">List</h3><p className="max-w-[78ch] text-[15px] text-muted">The same stocks as rows. Search, or filter by side, sector and setup. Press a heading to sort, press a stock to open it.</p></div>
        <div data-stage="light" className="stage rounded-[8px] px-4 pb-3 pt-2"><DataTable caption="Sample list" rows={LISTED.map(named)} rowKey={(s) => s.symbol} columns={COLUMNS} /><p className="pt-2 text-[12px] text-muted">Sample data: the first three, the last two and one between them.</p></div>
      </article>
      <Screen id="agents" name="Agents" text="Eleven agents run together on every finished 5-minute candle. You see how many stocks each step found, when each agent last ran, and what it reported." more="When agents disagree, the record names them."><PassPicture /></Screen>
    </section>
  );
}
