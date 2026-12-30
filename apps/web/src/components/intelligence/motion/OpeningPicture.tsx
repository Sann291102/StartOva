'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { fmt } from '@/lib/format';
import { clockOf, groupAt, heightOf, inRange, known, lastExit, sectorsOf, type Group, type Lane } from '@/lib/intelligence/motion/model';
import type { Player } from './player';

const WORDS: Record<Group, string> = { up: 'Above its opening range', down: 'Below its opening range', back: 'Back inside', in: 'Has not left yet' };
/** Cut inside a word where it has to be: "Consumer Discretionary" and "Consumer Services" must not both become "Consumer". */
const cut = (name: string, most: number) => (name.length <= most ? name : `${name.slice(0, most - 1).trimEnd()}…`);
const COLOURS = ['--text', '--muted', '--accent', '--accent-bg', '--green', '--red', '--border2', '--card', '--bg'] as const;
type Colours = Record<(typeof COLOURS)[number], string>;

interface Props {
  lanes: readonly Lane[];
  /** Candles of the opening. */
  opening: number;
  player: Player;
  only: Group | null;
  chosen: string;
  onChoose: (symbol: string) => void;
  /** The live price, only on the newest candle of an open market. */
  priceOf: ((symbol: string) => number | undefined) | null;
  dark: boolean;
}
interface Place { lane: Lane; pos: number }
interface Spot { lane: Lane; x: number; y: number }

/**
 * Every stock on its own thin lane, sector beside sector. The middle band is the high and low of
 * its first minutes; how far above or below it stands is counted in ranges, so that a calm and a
 * restless stock can be compared. The place follows the live price. The colour is a fact of closed
 * candles and changes only when one has closed outside, or back inside.
 */
export function OpeningPicture({ lanes, opening, player, only, chosen, onChoose, priceOf, dark }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, tall: false });
  const [over, setOver] = useState<Spot | null>(null);
  const spots = useRef<Spot[]>([]);
  const sectors = useMemo(() => sectorsOf(lanes), [lanes]);

  useLayoutEffect(() => {
    const el = box.current!;
    const fit = () => {
      const w = el.clientWidth;
      const tall = w < 620;
      setSize((s) => (s.w === w ? s : { w, tall, h: tall ? 880 : Math.round(Math.min(480, Math.max(400, w * 0.36))) }));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { w, h, tall } = size;
  /** Room on the right for the words of the lines, where there is any. */
  const end = tall ? h - 4 : w - (w > 820 ? 122 : 8);
  const places = useMemo((): { groups: { name: string; from: number; to: number }[]; all: Place[] } => {
    const all: Place[] = [];
    const groups: { name: string; from: number; to: number }[] = [];
    const n = Math.max(1, lanes.length);
    const each = tall ? (h - 40 - sectors.length * 18) / n : (end - 22 - (sectors.length - 1) * 14) / n;
    let at = tall ? 30 : 14;
    for (const s of sectors) {
      if (tall) at += 18;
      const from = at;
      for (const lane of s.lanes) { all.push({ lane, pos: at + each / 2 }); at += each; }
      groups.push({ name: s.name, from, to: at });
      if (!tall) at += 14;
    }
    return { groups, all };
  }, [sectors, lanes.length, tall, h, end]);

  const now = useRef({ player, only, chosen, over, priceOf });
  now.current = { player, only, chosen, over, priceOf };

  const draw = useCallback(() => {
    const el = canvas.current;
    const pen = el?.getContext('2d');
    if (!el || !pen || !w) return;
    const { player: p, only: one, chosen: picked, over: hovered, priceOf: price } = now.current;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (el.width !== Math.round(w * ratio) || el.height !== Math.round(h * ratio)) { el.width = Math.round(w * ratio); el.height = Math.round(h * ratio); }
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, w, h);
    const style = getComputedStyle(el);
    const c = Object.fromEntries(COLOURS.map((k) => [k, style.getPropertyValue(k).trim()])) as Colours;
    const face = style.fontFamily;
    /** From 0 (far below) to 1 (far above) to a place on the picture. */
    const val = (f: number) => (tall ? 16 + f * (w - 32) : 22 + (1 - f) * (h - 74));
    const [hi, lo] = [val(heightOf(1)), val(heightOf(0))];
    const line = (x0: number, y0: number, x1: number, y1: number) => { pen.beginPath(); pen.moveTo(x0, y0); pen.lineTo(x1, y1); pen.stroke(); };
    const across = (v: number) => (tall ? line(v, 24, v, end) : line(8, v, end, v));
    const ring = (x: number, y: number, r: number, colour: string, width: number) => { pen.strokeStyle = colour; pen.lineWidth = width; pen.beginPath(); pen.arc(x, y, r, 0, 7); pen.stroke(); };

    pen.fillStyle = c['--accent-bg'];
    if (tall) pen.fillRect(lo, 24, hi - lo, end - 24); else pen.fillRect(8, hi, end - 8, lo - hi);
    pen.lineWidth = 1;
    pen.strokeStyle = c['--border2'];
    pen.setLineDash([3, 5]);
    for (const u of [2, 3, -1, -2]) across(val(heightOf(u)));
    pen.setLineDash([]);
    pen.strokeStyle = c['--accent'];
    pen.lineWidth = 1.4;
    across(hi);
    across(lo);

    const measuring = p.k < opening;
    pen.font = `13px ${face}`;
    pen.textBaseline = 'middle';
    pen.fillStyle = c['--muted'];
    if (tall) {
      pen.textAlign = 'center';
      pen.fillText('Below', val(0.13), 12);
      pen.fillText('Above', val(0.87), 12);
      pen.fillStyle = c['--accent'];
      pen.fillText(measuring ? 'Measuring' : `First ${opening * 5} min`, val(0.5), 12);
    } else if (w > 820) {
      pen.textAlign = 'left';
      for (const [words, u] of [['2 ranges above', 3], ['1 range above', 2], ['1 range below', -1], ['2 ranges below', -2]] as const) pen.fillText(words, end + 10, val(heightOf(u)));
      pen.fillStyle = c['--accent'];
      const when = measuring ? 'so far' : `at ${clockOf(opening)}`;
      pen.fillText(`High ${when}`, end + 10, hi);
      pen.fillText(`Low ${when}`, end + 10, lo);
    }
    places.groups.forEach((g, i) => {
      pen.fillStyle = c['--text'];
      if (tall) { pen.textAlign = 'left'; pen.fillText(cut(g.name, 26), 12, g.from - 9); return; }
      pen.strokeStyle = c['--border2'];
      pen.lineWidth = 1;
      line(g.from, h - 44, g.to, h - 44);
      pen.textAlign = 'center';
      // Two rows of names, so that each has the room of its neighbours too.
      const room = Math.min(...[places.groups[i - 2], places.groups[i + 2]].map((o) => (o ? Math.abs((o.from + o.to) / 2 - (g.from + g.to) / 2) : 260))) - 10;
      pen.fillText(cut(g.name, Math.max(4, Math.floor(room / 7.2))), Math.min(end - 24, Math.max(34, (g.from + g.to) / 2)), i % 2 ? h - 11 : h - 28);
    });

    const at = p.playing ? p.time.current : p.k;
    const whole = Math.floor(at);
    const part = at - whole;
    const r = tall ? 2.7 : w > 900 ? 3.4 : 2.9;
    const far: { d: number; spot: Spot }[] = [];
    const out: Spot[] = [];
    for (const { lane, pos } of places.all) {
      let u = known(lane.u, whole);
      if (u === null) continue;
      const next = part > 0 ? lane.u[whole] : null;
      if (next != null) u += (next - u) * part;
      const quote = !p.playing && p.newest && !lane.behind ? price?.(lane.symbol) : undefined;
      if (quote !== undefined && !lane.forming) u = inRange(quote, lane);
      const group = groupAt(lane.exits, whole);
      const v = val(heightOf(u));
      const [x, y] = tall ? [v, pos] : [pos, v];
      const strength = (one && group !== one ? 0.12 : 1) * (lane.behind ? 0.45 : 1);
      const colour = group === 'up' ? c['--green'] : group === 'down' ? c['--red'] : group === 'back' ? c['--muted'] : c['--border2'];
      if (group === 'up' || group === 'down') {
        pen.globalAlpha = strength * 0.5;
        pen.strokeStyle = colour;
        pen.lineWidth = 1.5;
        const edge = group === 'up' ? hi : lo;
        if (tall) line(edge, y, x, y); else line(x, edge, x, y);
        if (!one || group === one) far.push({ d: Math.abs(u - 0.5), spot: { lane, x, y } });
      }
      pen.globalAlpha = strength;
      pen.beginPath();
      pen.arc(x, y, group === 'in' ? r * 0.85 : r, 0, 7);
      if (group === 'back') { pen.fillStyle = c['--bg']; pen.fill(); pen.strokeStyle = colour; pen.lineWidth = 1.4; pen.stroke(); } else { pen.fillStyle = colour; pen.fill(); }
      if (p.playing) for (const e of lane.exits) {
        const since = at - e[0] - 1;
        if (since >= 0 && since < 1.8) { pen.globalAlpha = strength * (1 - since / 1.8); ring(x, y, r + since * 8, c['--accent'], 1.6); }
      }
      out.push({ lane, x, y });
    }
    pen.globalAlpha = 1;
    spots.current = out;

    // The names of those furthest away, where there is room for them.
    pen.font = `600 12px ${face}`;
    pen.textAlign = 'center';
    const used: [number, number, number][] = tall ? places.groups.map((g) => { const half = pen.measureText(cut(g.name, 26)).width / 2; return [12 + half, g.from - 9, half]; }) : [];
    const name = ({ lane, x, y }: Spot, must: boolean) => {
      const half = pen.measureText(lane.symbol).width / 2 + 3;
      const nx = Math.min(Math.max(x, half + 4), (tall ? w : end) - half - 2);
      const ny = y + (tall || y < (hi + lo) / 2 ? -11 : 12);
      if (!must && used.some(([a, b, o]) => Math.abs(a - nx) < o + half && Math.abs(b - ny) < 14)) return;
      used.push([nx, ny, half]);
      pen.lineWidth = 3.5;
      pen.lineJoin = 'round';
      pen.strokeStyle = c['--bg'];
      pen.strokeText(lane.symbol, nx, ny);
      pen.fillStyle = c['--text'];
      pen.fillText(lane.symbol, nx, ny);
    };
    const mine = out.find((s) => s.lane.symbol === picked);
    if (mine) { ring(mine.x, mine.y, r + 4, c['--accent'], 2); name(mine, true); }
    // As many on each side, so that a falling day names the few that rose too.
    far.sort((a, b) => b.d - a.d);
    const each = tall ? 8 : 16;
    const above = far.filter(({ spot }) => (tall ? spot.x > hi : spot.y < hi)).slice(0, each);
    const below = far.filter(({ spot }) => (tall ? spot.x < lo : spot.y > lo)).slice(0, each);
    for (const { spot } of [...above, ...below]) if (spot !== mine && spot.lane.symbol !== picked) name(spot, false);
    if (hovered && hovered.lane.symbol !== picked) { const s = out.find((o) => o.lane === hovered.lane); if (s) ring(s.x, s.y, r + 3.5, c['--text'], 1.5); }
  }, [w, h, tall, end, opening, places]);

  useEffect(() => player.onFrame(draw), [player, draw]);
  // Any change of what is shown draws once more; nothing is drawn while nothing changes.
  useEffect(() => { draw(); });
  useEffect(() => { const t = requestAnimationFrame(draw); return () => cancelAnimationFrame(t); }, [dark, draw]);

  const near = (e: PointerEvent, reach: number): Spot | null => {
    const r = canvas.current!.getBoundingClientRect();
    const [x, y] = [e.clientX - r.left, e.clientY - r.top];
    let best: Spot | null = null;
    let least = reach;
    for (const s of spots.current) { const d = Math.hypot(s.x - x, s.y - y); if (d < least) { least = d; best = s; } }
    return best;
  };
  const price = over ? (priceOf?.(over.lane.symbol) ?? null) : null;
  const exit = over ? lastExit(over.lane.exits, player.k) : null;

  return (
    <div ref={box} className="relative" data-testid="opening-picture" data-lanes={lanes.length}>
      <canvas
        ref={canvas}
        role="img"
        aria-label="Every stock on its own lane, grouped by sector. The middle band is the high and low of its first minutes. Points above it closed above, points below it closed below, hollow points came back inside. The list beside the chart says the same in words."
        className="block w-full cursor-pointer touch-pan-y"
        style={{ height: h || 420 }}
        onPointerMove={(e) => { if (e.pointerType === 'touch') return; const s = near(e, 16); if (s?.lane !== over?.lane) setOver(s); }}
        onPointerLeave={() => setOver(null)}
        onClick={(e) => { const s = near(e as unknown as PointerEvent, 24); if (s) onChoose(s.lane.symbol); }}
      />
      {over && !player.playing && (
        <div role="status" data-testid="opening-tip" className="pointer-events-none absolute z-[3] w-[248px] rounded-[8px] border border-border2 bg-card px-3 py-2.5 text-[13px] shadow-elev3" style={{ left: Math.min(Math.max(8, over.x + 14), w - 256), ...(over.y > h * 0.55 ? { bottom: h - over.y + 12 } : { top: over.y + 14 }) }}>
          <p><b className="text-[14px]">{over.lane.symbol}</b> <span className="text-muted">{over.lane.sector}</span></p>
          {price !== null && <p>₹{fmt(price)} now</p>}
          <p className="text-muted">Range ₹{fmt(over.lane.low)} to ₹{fmt(over.lane.high)}{over.lane.forming ? ' so far' : ''}</p>
          <p>{over.lane.forming ? 'The range is being measured' : WORDS[groupAt(over.lane.exits, player.k)]}{exit ? `. Closed there at ${clockOf(exit[0] + 1)}${exit[2] === null ? '' : `, on ${exit[2].toFixed(1)}× the volume of an average candle`}.` : '.'}</p>
        </div>
      )}
    </div>
  );
}
