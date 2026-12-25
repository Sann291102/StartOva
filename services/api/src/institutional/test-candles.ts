import type { Bar } from '@startova/strategy-core';

/** TEST DATA. Eight sessions of a quiet, slightly rising stock, then the setup of the plan on the last one. Used by specs only. */
export type Row = readonly [o: number, h: number, l: number, c: number];
export const STORY: readonly Row[] = [
  [106, 106.6, 104.8, 105], [105, 105.4, 102.6, 103], [103, 103.4, 100.1, 101], [101, 103.6, 100.8, 103.2], [103.2, 105, 102.8, 104.6],
  [104.6, 105.2, 103.8, 104], [104, 104.3, 102, 102.4], [102.4, 102.8, 100, 100.9], [100.9, 102.9, 100.7, 102.4], [102.4, 102.8, 101.2, 101.5],
  [101.5, 101.8, 98.2, 100.8], [100.8, 101.6, 100.3, 100.6], [100.6, 103.6, 100.5, 103.4], [103.4, 106.8, 103.2, 106.5],
  [106.5, 108, 105.9, 107.6], [107.6, 108.2, 106.4, 106.8], [106.8, 107, 104.6, 104.9], [104.9, 105.1, 102.6, 102.9], [102.9, 103.2, 101.2, 102.6],
];
const FIVE = 300_000;

/** Candles whose last one is the return to the block, opening at `returnAt` (epoch ms, during a session). */
export function setupCandles(returnAt: number, after: readonly Row[] = []): Bar[] {
  const start = returnAt - (STORY.length - 1) * FIVE, open = Date.parse(`${new Date(returnAt + 330 * 60_000).toISOString().slice(0, 10)}T09:15:00+05:30`);
  const out: Bar[] = [];
  for (let d = 9; d >= 1; d--) {
    const day = open - d * 86_400_000;
    // One wave a day, each a little higher: rising larger charts, with a range that reaches well above the story.
    const wave = (i: number) => 104 + (9 - d) * 0.6 + Math.sin((i / 75) * 2 * Math.PI) * 5 + (i / 75) * 0.6;
    for (let i = 0; i < 75; i++) out.push({ t: day + i * FIVE, o: wave(i), h: Math.max(wave(i), wave(i + 1)) + 0.5, l: Math.min(wave(i), wave(i + 1)) - 0.5, c: wave(i + 1), v: 1000 });
  }
  for (let t = open, i = 0; t < start; t += FIVE, i++) out.push({ t, ...(i === 5 ? { o: 107, h: 115, l: 106, c: 106.6 } : i % 2 ? { o: 107, h: 108, l: 106, c: 106.6 } : { o: 106.6, h: 107.9, l: 106.1, c: 107 }), v: 1000 });
  [...STORY, ...after].forEach(([o, h, l, c], i) => out.push({ t: start + i * FIVE, o, h, l, c, v: 1500 }));
  return out;
}
