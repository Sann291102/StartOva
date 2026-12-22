import { num, round } from '../rng';
import type { QuestionTemplate } from '../types';
import { keyOf, mcq, numeric, template, trueFalse } from './helpers';

/** Trend basics: swing sequences, moving averages, trend or range. */

type TrendKind = 'Uptrend' | 'Downtrend' | 'Range';

/** Higher highs and higher lows, lower highs and lower lows, or level swings within `tol`. */
export function trendOf(highs: number[], lows: number[], tol: number): TrendKind | 'Unclear' {
  const rising = (v: number[]) => v.every((x, i) => i === 0 || x > v[i - 1]);
  const falling = (v: number[]) => v.every((x, i) => i === 0 || x < v[i - 1]);
  if (rising(highs) && rising(lows)) return 'Uptrend';
  if (falling(highs) && falling(lows)) return 'Downtrend';
  const span = (v: number[]) => Math.max(...v) - Math.min(...v);
  if (span(highs) <= tol && span(lows) <= tol) return 'Range';
  return 'Unclear';
}

const classifyTrend = template({
  id: 'tr-classify',
  lessonId: 'trend-basics',
  objectiveId: 'classify-trend',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const kind = rng.pick<TrendKind>(['Uptrend', 'Downtrend', 'Range']);
    const n = difficulty === 1 ? 3 : 4;
    const tol = 6;
    for (;;) {
      const base = rng.int(200, 2000);
      const highs: number[] = [];
      const lows: number[] = [];
      for (let i = 0; i < n; i++) {
        if (kind === 'Range') {
          highs.push(round(base + 20 + rng.real(0, tol)));
          lows.push(round(base + rng.real(0, tol)));
        } else {
          // Difficulty 3 uses small steps, so the progression must be read carefully.
          const step = (difficulty === 3 ? rng.real(1, 4) : rng.real(6, 15)) * (kind === 'Uptrend' ? 1 : -1);
          highs.push(round((highs[i - 1] ?? base + 20) + (i === 0 ? 0 : step)));
          lows.push(round((lows[i - 1] ?? base) + (i === 0 ? 0 : step * rng.real(0.6, 1.2))));
        }
      }
      if (trendOf(highs, lows, tol) !== kind) continue;
      const seq = highs.map((h, i) => `high ${num(h)}, low ${num(lows[i])}`).join('; then ');
      const why: Record<TrendKind, string> = {
        Uptrend: 'each swing high and each swing low is higher than the one before',
        Downtrend: 'each swing high and each swing low is lower than the one before',
        Range: `the highs and the lows stay within ${tol} points of each other, with no progress`,
      };
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'These swing highs and lows are listed oldest first. How does the lesson classify this market?',
          scenario: `Swings: ${seq}. Treat swings within ${tol} points as level.`,
          explanation: `It is ${({ Uptrend: 'an uptrend', Downtrend: 'a downtrend', Range: 'a range' } as const)[kind]}: ${why[kind]}.`,
          data: { highs, lows, tol },
        },
        { text: kind, explanation: `Correct: ${why[kind]}.` },
        (['Uptrend', 'Downtrend', 'Range'] as TrendKind[]).filter((k) => k !== kind).map((k) => ({ text: k, explanation: `That would need ${why[k]}.` })),
      );
    }
  },
  solve(q) {
    const { highs, lows, tol } = q.data as { highs: number[]; lows: number[]; tol: number };
    return keyOf(q, trendOf(highs, lows, tol));
  },
});

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

const smaValue = template({
  id: 'tr-sma-value',
  lessonId: 'trend-basics',
  objectiveId: 'moving-average-position',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const n = difficulty === 1 ? 3 : 5;
    const closes: number[] = [];
    let p = rng.int(100, 1500);
    for (let i = 0; i < n + 1; i++) {
      p = round(p + rng.real(-6, 6));
      closes.push(p);
    }
    const answer = round(mean(closes.slice(-n)));
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `What is the ${n}-period simple moving average at the latest close?`,
        scenario: `Closes, oldest first: ${closes.map((c) => num(c)).join(', ')}.`,
        explanation: `The ${n}-period SMA is the mean of the last ${n} closes: (${closes.slice(-n).map((c) => num(c)).join(' + ')}) ÷ ${n} = ${num(answer)}.`,
        data: { closes, n },
      },
      answer,
      0.011,
      undefined,
      [
        { value: round(mean(closes)), explanation: `That averages all ${n + 1} closes; the ${n}-period SMA uses only the last ${n}.` },
        { value: round(mean(closes.slice(0, n))), explanation: 'That averages the oldest closes; the SMA at the latest close uses the most recent ones.' },
        { value: closes[closes.length - 1], explanation: 'That is the latest close, not the average.' },
      ],
    );
  },
  solve(q) {
    const { closes, n } = q.data as { closes: number[]; n: number };
    return round(mean(closes.slice(-n)));
  },
});

type Position = 'Price above a rising average' | 'Price above a falling average' | 'Price below a rising average' | 'Price below a falling average';

export function smaPosition(closes: number[], n: number): Position | null {
  const now = mean(closes.slice(-n));
  const before = mean(closes.slice(-n - 1, -1));
  const last = closes[closes.length - 1];
  if (Math.abs(now - before) < 1e-9 || Math.abs(last - now) < 1e-9) return null;
  return `Price ${last > now ? 'above' : 'below'} a ${now > before ? 'rising' : 'falling'} average` as Position;
}

const smaPositionQ = template({
  id: 'tr-sma-position',
  lessonId: 'trend-basics',
  objectiveId: 'moving-average-position',
  format: 'multiple-choice',
  difficulties: [2, 3],
  generate(rng, difficulty) {
    const n = 3;
    for (;;) {
      const closes: number[] = [];
      let p = rng.int(100, 1500);
      for (let i = 0; i < n + 1; i++) {
        p = round(p + rng.real(-8, 8));
        closes.push(p);
      }
      const pos = smaPosition(closes, n);
      if (!pos) continue;
      const now = round(mean(closes.slice(-n)));
      const before = round(mean(closes.slice(-n - 1, -1)));
      const all: Position[] = ['Price above a rising average', 'Price above a falling average', 'Price below a rising average', 'Price below a falling average'];
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: `Using a ${n}-period simple moving average, which description fits the latest close?`,
          scenario: `Closes, oldest first: ${closes.map((c) => num(c)).join(', ')}.`,
          explanation: `The SMA was ${num(before)} one close earlier and is ${num(now)} now, so it is ${now > before ? 'rising' : 'falling'}; the latest close ${num(closes[n])} is ${closes[n] > now ? 'above' : 'below'} it.`,
          data: { closes, n },
        },
        { text: pos, explanation: 'Correct.' },
        all.filter((a) => a !== pos).map((a) => ({ text: a, explanation: `Compare the latest close with the current SMA (${num(now)}), and the current SMA with the one before (${num(before)}).` })),
      );
    }
  },
  solve(q) {
    const { closes, n } = q.data as { closes: number[]; n: number };
    return keyOf(q, smaPosition(closes, n) ?? '');
  },
});

const TREND_STATEMENTS: Array<{ s: string; t: boolean; why: string }> = [
  { s: 'One higher high, without a higher low, is enough to call an uptrend.', t: false, why: 'An uptrend needs both higher highs and higher lows.' },
  { s: 'In a range, swings overlap and make no progress in one direction.', t: true, why: 'That is how the lesson describes a ranging market.' },
  { s: 'A moving average that flattens while price crosses it back and forth is typical of a range.', t: true, why: 'A trend shows an average with a clear slope; a range flattens it.' },
  { s: 'A moving average usually turns before price does.', t: false, why: 'The average is built from past closes, so it lags price.' },
  { s: 'A downtrend is a series of lower highs and lower lows.', t: true, why: 'That is the definition in the lesson.' },
];

const trendVsRange = template({
  id: 'tr-trend-vs-range-tf',
  lessonId: 'trend-basics',
  objectiveId: 'trend-vs-range',
  format: 'true-false',
  difficulties: [1, 2],
  generate(rng, difficulty) {
    const item = rng.pick(TREND_STATEMENTS);
    return trueFalse({ templateId: this.id, objectiveId: this.objectiveId, difficulty, prompt: `True or false: ${item.s}`, explanation: item.why, data: { s: item.s } }, item.t, item.why);
  },
  solve(q) {
    return TREND_STATEMENTS.find((x) => x.s === (q.data as { s: string }).s)!.t ? 'true' : 'false';
  },
});

type Regime = 'Trending: the average slopes and price stays on one side of it' | 'Ranging: the average is flat and price keeps crossing it';

export function regimeOf(closes: number[], sma: number[]): Regime | null {
  const sides = closes.map((c, i) => Math.sign(c - sma[i]));
  const crosses = sides.filter((s, i) => i > 0 && s !== 0 && sides[i - 1] !== 0 && s !== sides[i - 1]).length;
  const slopePct = ((sma[sma.length - 1] - sma[0]) / sma[0]) * 100;
  if (Math.abs(slopePct) >= 0.5 && crosses === 0 && sides.every((x) => x === sides[0] && x !== 0)) return 'Trending: the average slopes and price stays on one side of it';
  if (Math.abs(slopePct) < 0.15 && crosses >= 2) return 'Ranging: the average is flat and price keeps crossing it';
  return null;
}

const trendVsRangeData = template({
  id: 'tr-trend-vs-range-data',
  lessonId: 'trend-basics',
  objectiveId: 'trend-vs-range',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const trending = rng.next() < 0.5;
      const base = rng.int(200, 2000);
      const dir = rng.next() < 0.5 ? 1 : -1;
      const sma: number[] = [];
      const closes: number[] = [];
      for (let i = 0; i < 6; i++) {
        if (trending) {
          const m = round(base * (1 + dir * 0.002 * i * (difficulty === 3 ? 1 : 1.5)));
          sma.push(m);
          closes.push(round(m + dir * base * rng.real(0.002, 0.006, 4)));
        } else {
          const m = round(base * (1 + rng.real(-0.0004, 0.0004, 5)));
          sma.push(m);
          closes.push(round(m + (i % 2 === 0 ? 1 : -1) * base * rng.real(0.002, 0.006, 4)));
        }
      }
      const regime = regimeOf(closes, sma);
      if (!regime) continue;
      const all: Regime[] = ['Trending: the average slopes and price stays on one side of it', 'Ranging: the average is flat and price keeps crossing it'];
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'Six sessions of closes and their 20-period simple moving average are listed, oldest first. Which description fits?',
          scenario: closes.map((c, i) => `close ${num(c)} (average ${num(sma[i])})`).join('; ') + '.',
          explanation: regime.startsWith('Trending')
            ? `The average moved from ${num(sma[0])} to ${num(sma[5])}, a clear slope, and every close stayed on one side of it.`
            : `The average barely moved (${num(sma[0])} to ${num(sma[5])}) while closes switched sides of it again and again.`,
          data: { closes, sma },
        },
        { text: regime, explanation: 'Correct.' },
        [
          ...all.filter((r) => r !== regime).map((r) => ({ text: r, explanation: 'Compare the first and last average values for slope, and count how often the closes switch sides.' })),
          { text: 'Neither can be told without a forecast of the next session', explanation: 'Trend and range describe what already happened: the slope of the average and how price sat around it.' },
        ],
      );
    }
  },
  solve(q) {
    const { closes, sma } = q.data as { closes: number[]; sma: number[] };
    return keyOf(q, regimeOf(closes, sma) ?? '');
  },
});

export const TREND_TEMPLATES: QuestionTemplate[] = [classifyTrend, smaValue, smaPositionQ, trendVsRange, trendVsRangeData];
