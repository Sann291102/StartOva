/**
 * The sample market of the approved design: made-up stocks ("METAL14"), made-up
 * moves. It is drawn only on public pages, always beside the words "Sample
 * data", because a visitor without an account sees no market data. No real
 * name or price belongs in here, and nothing inside the app may import it.
 *
 * Everything comes from a fixed seed, so server and browser draw the same.
 */
export function dice(seed: number) {
  let state = seed;
  return () => (state = (state * 16807) % 2147483647) / 2147483647;
}

export interface SampleStock {
  sector: string;
  symbol: string;
  change: number;
  price: number;
  value: number;
}

const SECTORS: Array<[string, number, number, string]> = [
  ['Banks', 26, 0.5, 'BANK'], ['IT services', 16, -1.1, 'IT'], ['Energy', 18, 0.9, 'ENERGY'], ['Autos', 17, 0.2, 'AUTO'], ['Pharma', 21, -0.4, 'PHARMA'], ['Metals', 15, 1.6, 'METAL'],
  ['Consumer', 22, -0.1, 'CONSUM'], ['Finance', 24, 0.3, 'FIN'], ['Construction', 16, 0.7, 'BUILD'], ['Power', 12, 1.2, 'POWER'], ['Chemicals', 11, -0.8, 'CHEM'], ['Telecom', 10, -0.2, 'TELCO'],
];

export const SAMPLE_STOCKS: readonly SampleStock[] = (() => {
  const roll = dice(7);
  const list: SampleStock[] = [];
  for (const [sector, count, drift, code] of SECTORS) {
    for (let i = 1; i <= count; i++) {
      const change = +(drift + (roll() - 0.5) * 3.6).toFixed(2);
      const price = 200 + roll() * 2400;
      const value = roll() * roll() * 900 + 20;
      for (let skip = 0; skip < 36; skip++) roll(); // figures of the design that no public page shows
      list.push({ sector, symbol: code + String(i).padStart(2, '0'), change, price, value });
    }
  }
  return list;
})();

export const sampleStock = (symbol: string) => SAMPLE_STOCKS.find((s) => s.symbol === symbol)!;
export const RISERS = SAMPLE_STOCKS.filter((s) => s.change > 0).sort((a, b) => b.change - a.change);
export const FALLERS = SAMPLE_STOCKS.filter((s) => s.change < 0).sort((a, b) => a.change - b.change);

export interface FanShape {
  width: number;
  height: number;
  /** Where the lines start, where the day ends, and where the bar stands. */
  from: number;
  to: number;
  bar: number;
  top: number;
  bottom: number;
  steps: number;
  power: number;
  amp: number;
}

export interface Fan {
  zero: number;
  up: string;
  down: string;
  lines: Array<{ symbol: string; change: number; y: number[] }>;
}

/** Every stock leaves one point and ends at its own move. */
export function drawFan(o: FanShape): Fan {
  const all = [...RISERS, ...[...FALLERS].reverse()];
  const zero = Math.round(o.top + ((o.bottom - o.top) * RISERS.length) / all.length);
  const most = RISERS[0]!.change;
  const least = -FALLERS[0]!.change;
  const place = (c: number) => (c >= 0 ? zero - Math.pow(c / most, 0.8) * (zero - o.top - 6) : zero + Math.pow(-c / least, 0.8) * (o.bottom - zero - 6));
  const roll = dice(404);
  const lines: Fan['lines'] = [];
  let up = '';
  let down = '';
  all.forEach((s, i) => {
    const end = place(s.change) - zero;
    const y: number[] = [];
    let sway = 0;
    for (let j = 0; j <= o.steps; j++) {
      const t = j / o.steps;
      sway = sway * 0.55 + (roll() - 0.5) * o.amp * (o.height / 22);
      y.push(Math.round(Math.max(o.top - 14, Math.min(o.bottom + 14, zero + end * Math.pow(t, o.power) + sway * Math.sin(Math.PI * t) * Math.pow(t, 0.7) * 2.1))));
    }
    y[0] = zero;
    y[o.steps] = Math.round(place(s.change));
    lines.push({ symbol: s.symbol, change: s.change, y });
    let path = `M${o.from} ${zero}`;
    let px = o.from;
    let py = zero;
    for (let j = 1; j <= o.steps; j++) {
      const x = Math.round(o.from + ((o.to - o.from) * j) / o.steps);
      path += `l${x - px} ${y[j]! - py}`;
      px = x;
      py = y[j]!;
    }
    const slot = Math.round(o.top + ((o.bottom - o.top) * (i + 0.5)) / all.length);
    const bend = (o.bar - o.to) * 0.5;
    path += `C${Math.round(px + bend)} ${py} ${Math.round(o.bar - bend)} ${slot} ${o.bar} ${slot}`;
    if (s.change > 0) up += path;
    else down += path;
  });
  return { zero, up, down, lines };
}

export interface CandleShape {
  width: number;
  height: number;
  seed: number;
  last: number;
  volume?: boolean;
  average?: boolean;
  labels: string[];
}

/** Seventy sample candles, scaled so that the last one closes at `last`. */
export function drawCandles(o: CandleShape) {
  const roll = dice(o.seed);
  const n = 70;
  let p = 100;
  const raw = Array.from({ length: n }, () => {
    const open = p;
    p *= 1 + (roll() - 0.48) * 0.012;
    return [open, p, Math.max(open, p) * (1 + roll() * 0.004), Math.min(open, p) * (1 - roll() * 0.004), 0.3 + roll() * 0.7] as const;
  });
  const scale = o.last / p;
  const bars = raw.map(([a, b, h, l, v]) => ({ open: a * scale, close: b * scale, high: h * scale, low: l * scale, volume: v }));
  const low = Math.min(...bars.map((b) => b.low));
  const high = Math.max(...bars.map((b) => b.high));
  const volumeHeight = o.volume ? o.height * 0.14 : 0;
  const inner = o.height - volumeHeight - 26;
  const right = o.width - 64;
  const step = right / n;
  const y = (v: number) => +(10 + ((high - v) / (high - low)) * (inner - 16)).toFixed(1);
  const x = (i: number) => +(i * step + step / 2).toFixed(1);
  const side = () => ({ wicks: '', bodies: '', volume: '' });
  const up = side();
  const down = side();
  bars.forEach((b, i) => {
    const to = b.close >= b.open ? up : down;
    const w = (step * 0.64).toFixed(1);
    const left = (x(i) - step * 0.32).toFixed(1);
    to.wicks += `M${x(i)} ${y(b.high)}V${y(b.low)}`;
    to.bodies += `M${left} ${y(Math.max(b.open, b.close))}h${w}v${Math.max(1, Math.abs(y(b.open) - y(b.close))).toFixed(1)}h-${w}z`;
    if (o.volume) {
      const h = (b.volume * volumeHeight).toFixed(1);
      to.volume += `M${left} ${(o.height - 20 - +h).toFixed(1)}h${w}v${h}h-${w}z`;
    }
  });
  const average = o.average
    ? bars.flatMap((_, i) => (i < 19 ? [] : [`${x(i)},${y(bars.slice(i - 19, i + 1).reduce((a, b) => a + b.close, 0) / 20)}`])).join(' ')
    : '';
  const levels = Array.from({ length: 5 }, (_, k) => { const v = low + ((high - low) * k) / 4; return { y: y(v), text: Math.round(v).toLocaleString('en-IN') }; });
  return { up, down, average, levels, right, x, y, bars };
}
