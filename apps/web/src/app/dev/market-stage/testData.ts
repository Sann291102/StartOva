import { SESSION_SLOTS, SLOT_MS, pathOf, pctFrom, profileOf, type StageBar, type StageStock } from '@/lib/intelligence/stage/model';

/** TEST DATA: generated bars for "TEST001"... No real symbol or price. Same output every run. */
export function testStocks(count = 211): StageStock[] {
  let seed = 20261222;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bell = () => (rnd() + rnd() + rnd() + rnd() - 2) / 2;
  const open = Date.parse('2026-12-22T09:15:00+05:30');
  return Array.from({ length: count }, (_, i) => {
    const previousClose = 100 + rnd() * 3000;
    const drift = (bell() * 3.2 - 0.35) / SESSION_SLOTS;
    let p = previousClose * (1 + bell() * 0.012);
    const bars: StageBar[] = Array.from({ length: SESSION_SLOTS }, (_, k) => {
      const o = p;
      const c = o * (1 + (drift + bell() * 0.22) / 100);
      p = c;
      return { t: open + k * SLOT_MS, o, c, h: Math.max(o, c) * (1 + rnd() * 0.0009), l: Math.min(o, c) * (1 - rnd() * 0.0009), v: Math.round(1000 + rnd() * 9000 * (k < 6 || k > 68 ? 3 : 1)) };
    });
    return {
      symbol: `TEST${String(i + 1).padStart(3, '0')}`,
      name: 'Test data',
      ltp: p,
      previousClose,
      open: bars[0].o,
      high: Math.max(...bars.map((b) => b.h)),
      low: Math.min(...bars.map((b) => b.l)),
      pct: pctFrom(previousClose, p),
      path: pathOf(bars, previousClose),
      bars,
      profile: profileOf(bars),
      sector: null, state: 'Test state',
      checks: { held: 4 + (i % 6), of: 9 },
    };
  });
}

/** TEST DATA: `n` stocks tick by a few hundredths of a percent, for the load measurement. */
export function testTick(stocks: StageStock[], n: number): { stocks: StageStock[]; ticked: string[] } {
  const pick = new Set(Array.from({ length: n }, () => Math.floor(Math.random() * stocks.length)));
  const ticked: string[] = [];
  const next = stocks.map((s, i) => {
    if (!pick.has(i)) return s;
    ticked.push(s.symbol);
    const ltp = s.ltp * (1 + (Math.random() - 0.5) * 0.0012);
    return { ...s, ltp, high: Math.max(s.high!, ltp), low: Math.min(s.low!, ltp), pct: pctFrom(s.previousClose, ltp) };
  });
  return { stocks: next, ticked };
}
