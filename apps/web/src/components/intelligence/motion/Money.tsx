'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { SelectInput } from '@startova/ui';
import { CANDLES, clockOf, crore, moneyUntil, streamsOf, wholeParts, type MoneySector, type Stream } from '@/lib/intelligence/motion/model';
import { PlayerBar, usePlayer } from './player';
import { Key, Move, Part, STREAM_DOWN, STREAM_UP, Symbol, type PictureProps } from './parts';

/** 15 minutes each, 09:15 to 15:30. */
const PARTS = CANDLES / 3;
const DESK = { w: 1340, h: 500, flow: 1090, gap: 33 };
const PHONE = { w: 358, h: 420, flow: 236, gap: 31 };
/** A dot runs along its stream this long. */
const RUN_MS = 5_200;
const FRAME_MS = 32;

/** Board "Markets-River": rupees traded by sector through the day. A wider stream is more rupees. */
export function Money({ data, priceOf, live, phone, onOpen }: PictureProps) {
  const { sectors, crore: total } = data.money;
  const end = data.asOf === null ? 0 : data.asOf + 1;
  const player = usePlayer(end);
  const [lit, setLit] = useState<number | null>(null);
  const f = phone ? PHONE : DESK;
  const streams = useMemo(() => streamsOf(sectors, { w: f.flow, h: f.h - 40 }, PARTS, f.gap), [sectors, f]);
  // The newest moment is known to the candle. An earlier one is told at the end of its last whole 15 minutes.
  const told = player.newest ? player.k : wholeParts(player.k) * 3;
  const x = Math.min(1, Math.max(0, (player.k / 3 - 1) / (PARTS - 1))) * f.flow;
  const shown = lit !== null && sectors[lit] ? sectors[lit] : sectors[0];
  const soFar = player.newest ? total : sectors.reduce((s, q) => s + moneyUntil(q.parts, player.k), 0);
  const most = Math.max(...(shown?.stocks.map((s) => s.crore) ?? []), 1e-9);

  return (
    <div data-testid="motion-money" data-sectors={streams.length}>
      <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
        <p><span className="block text-[13px] text-muted">Traded until {clockOf(told)}</span><b className="text-[26px] leading-tight tabular-nums" data-testid="money-total">{crore(soFar)}</b><span className="block text-[13px] text-muted">{data.stocks.length} F&amp;O stocks</span></p>
        <div className="flex flex-wrap gap-x-5 gap-y-1 pb-1"><Key colour={STREAM_UP}>Sector is up</Key><Key colour={STREAM_DOWN}>Sector is down</Key><span className="text-[13px] text-muted">A wider stream means more rupees in those 15 minutes.{live && ' A dot is a new price: it rose or it fell.'}</span></div>
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${f.w} ${f.h}`} role="img" aria-label={`Rupees traded by sector, ${streams.length} ${streams.length === 1 ? 'stream' : 'streams'}, until ${clockOf(told)}. The list below says the same in numbers.`} className="block w-full" data-testid="money-river">
          <defs><clipPath id="money-until"><rect x="0" y="-10" width={player.k === 0 ? 0 : Math.max(2, x)} height={f.h + 20} style={{ transition: player.playing ? 'width .28s linear' : undefined }} /></clipPath></defs>
          <g clipPath="url(#money-until)" transform="translate(0 6)">
            {streams.map((s) => {
              const q = sectors[s.index]!;
              const colour = q.changePct >= 0 ? STREAM_UP : STREAM_DOWN;
              return <path key={s.name} d={s.path} data-testid="money-stream" data-sector={s.name} onClick={() => setLit(lit === s.index ? null : s.index)} className="cursor-pointer transition-opacity" style={{ fill: `color-mix(in srgb, ${colour} ${Math.round(14 + Math.min(1, Math.abs(q.changePct) / 1.8) * 34)}%, var(--bg))`, stroke: 'var(--bg)', strokeWidth: 1.6, opacity: lit === null || lit === s.index ? 1 : 0.18 }} />;
            })}
          </g>
          {!player.newest && <line x1={x} x2={x} y1="0" y2={f.h - 30} stroke="var(--accent)" strokeDasharray="4 5" />}
          <g transform="translate(0 6)">
            {streams.map((s) => {
              const q = sectors[s.index]!;
              return (
                <g key={s.name} className="cursor-pointer transition-opacity" opacity={lit === null || lit === s.index ? 1 : 0.25} onClick={() => setLit(lit === s.index ? null : s.index)}>
                  <path d={`M${Math.min(f.flow, ((sectors[s.index]!.parts.length - 1) / (PARTS - 1)) * f.flow) + 4} ${s.end.toFixed(1)}L${f.flow + 18} ${s.label.toFixed(1)}`} fill="none" stroke="var(--border2)" />
                  <text x={f.flow + 24} y={s.label - 1} fontSize={phone ? 11.5 : 13.5} fontWeight="600" fill="var(--text)">{s.name.length <= (phone ? 18 : 34) ? s.name : `${s.name.slice(0, phone ? 17 : 33).trimEnd()}…`}</text>
                  <text x={f.flow + 24} y={s.label + 13} fontSize={phone ? 11 : 12} fill="var(--muted)">{crore(player.newest ? q.crore : moneyUntil(q.parts, player.k))}{player.newest && <tspan fill={q.changePct >= 0 ? 'var(--up-text)' : 'var(--down-text)'}> {q.changePct >= 0 ? '+' : '−'}{Math.abs(q.changePct).toFixed(2)}%</tspan>}</text>
                </g>
              );
            })}
          </g>
          {(phone ? [0, 36, 72] : [0, 18, 36, 54, 72]).map((c) => <text key={c} x={Math.max(0, ((c / 3) / (PARTS - 1)) * f.flow)} y={f.h - 6} fontSize="12.5" fill="var(--muted)">{clockOf(c)}</text>)}
        </svg>
        {live && player.newest && <Dots streams={streams} sectors={sectors} priceOf={priceOf} frame={f} />}
      </div>
      <PlayerBar player={player} phone={phone} />
      <div className="grid gap-x-8 gap-y-5 pt-3 min-[1000px]:grid-cols-[minmax(0,1fr)_340px]">
        {shown && (
          <Part title={<>{shown.name}, most traded</>} side={<SelectInput aria-label="Sector" value={lit === null ? '' : String(lit)} onChange={(e) => setLit(e.target.value === '' ? null : Number(e.target.value))} className="!w-[190px]"><option value="">All streams</option>{sectors.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}</SelectInput>}>
            <ul data-testid="money-stocks">
              {shown.stocks.map((s) => (
                <li key={s.symbol} className="grid min-h-[38px] grid-cols-[116px_minmax(0,1fr)_96px_74px] items-center gap-3 border-b border-border max-[760px]:grid-cols-[104px_minmax(0,1fr)_78px_62px] max-[760px]:gap-2">
                  <Symbol symbol={s.symbol} onOpen={onOpen} className="truncate" />
                  <span className="h-2 rounded-full bg-border"><span className="block h-2 rounded-full" style={{ width: `${(s.crore / most) * 100}%`, background: s.changePct >= 0 ? STREAM_UP : STREAM_DOWN }} /></span>
                  <span className="text-right tabular-nums">{crore(s.crore)}</span><span className="text-right"><Move value={s.changePct} /></span>
                </li>
              ))}
            </ul>
            <p className="pt-2 text-muted">Until the newest candle. Press a stream, or choose a sector, to see its stocks. Press a stock for everything about it.</p>
          </Part>
        )}
        <Part title="How to read this">
          <ul className="flex flex-col gap-2">
            <li>These are rupees <b>traded</b> in the shares, volume times the average price of each candle. Every trade has a buyer and a seller, so money does not flow “in” or “out”.</li>
            <li>The colour is the move of the sector since yesterday, weighted by its rupees. It is that of the newest candle, also while the day is played again, and does not say who was stronger.</li>
            <li>“Other” holds the smallest sectors and stocks whose sector is not known yet.</li>
          </ul>
        </Part>
      </div>
    </div>
  );
}

interface Flight { line: readonly [number, number][]; shift: number; from: number; up: boolean }

/** A dot runs along its stream when a new price of one of its largest stocks arrives, and only then. */
function Dots({ streams, sectors, priceOf, frame }: { streams: readonly Stream[]; sectors: readonly MoneySector[]; priceOf: (s: string) => number | undefined; frame: { w: number; h: number } }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const before = useRef(new Map<string, number>());
  const flights = useRef<Flight[]>([]);
  const wake = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const s of streams) {
      const lines = s.height < 12 ? 1 : s.height < 26 ? 2 : 4;
      sectors[s.index]!.stocks.slice(0, lines).forEach(({ symbol }, j) => {
        const price = priceOf(symbol);
        const last = before.current.get(symbol);
        if (price === undefined) return;
        before.current.set(symbol, price);
        if (last === undefined || last === price || s.middle.length < 2) return;
        flights.current.push({ line: s.middle, shift: ((j - (lines - 1) / 2) * s.height * 0.8) / lines, from: performance.now(), up: price > last });
      });
    }
    // A busy second never becomes a crowd.
    if (flights.current.length > 160) flights.current.splice(0, flights.current.length - 160);
    if (flights.current.length) wake.current();
  });

  useEffect(() => {
    const el = canvas.current;
    const pen = el?.getContext('2d');
    if (!el || !pen) return undefined;
    let request = 0;
    let drawn = 0;
    const step = (t: number) => {
      request = 0;
      if (t - drawn >= FRAME_MS) {
        drawn = t;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        const by = (el.clientWidth / frame.w) * ratio;
        if (el.width !== Math.round(el.clientWidth * ratio)) { el.width = Math.round(el.clientWidth * ratio); el.height = Math.round(el.clientHeight * ratio); }
        pen.setTransform(1, 0, 0, 1, 0, 0);
        pen.clearRect(0, 0, el.width, el.height);
        pen.setTransform(by, 0, 0, by, 0, 0);
        const style = getComputedStyle(el);
        const [green, red] = ['--green', '--red'].map((c) => style.getPropertyValue(c).trim()) as [string, string];
        flights.current = flights.current.filter((d) => t - d.from < RUN_MS);
        for (const d of flights.current) {
          const at = Math.max(0, (t - d.from) / RUN_MS) * (d.line.length - 1);
          const i = Math.min(d.line.length - 2, Math.floor(at));
          const [[x0, y0], [x1, y1]] = [d.line[i]!, d.line[i + 1]!];
          const part = at - i;
          pen.globalAlpha = Math.min(1, 3 * (1 - (t - d.from) / RUN_MS));
          pen.fillStyle = d.up ? green : red;
          pen.beginPath();
          pen.arc(x0 + (x1 - x0) * part, 6 + y0 + (y1 - y0) * part + d.shift, 2.8, 0, 7);
          pen.fill();
        }
        pen.globalAlpha = 1;
      }
      if (flights.current.length) request = requestAnimationFrame(step);
    };
    wake.current = () => { if (!request) request = requestAnimationFrame(step); };
    return () => { cancelAnimationFrame(request); wake.current = () => undefined; };
  }, [frame]);

  return <canvas ref={canvas} aria-hidden="true" data-testid="money-dots" className="pointer-events-none absolute inset-0 h-full w-full" />;
}
