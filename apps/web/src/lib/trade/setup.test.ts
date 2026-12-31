import { describe, expect, it } from 'vitest';
import type { Candle } from '@startova/types';
import { chartHref, orderChart, positionChart } from '@/lib/account/chart-href';
import { readTrade } from './address';
import { layoutDrawingLabels, type DrawingViewport } from '@/lib/charts/drawings';
import { SETUP_SOURCE, contractDrawings, reward, setupDrawings, setupRange, type SetupView } from './setup';
import { readSetupRef } from './setup-ref';

const T0 = Date.parse('2026-12-28T05:00:00Z'), at = (i: number) => T0 + i * 300_000, ID = '7b1f7c9e-1111-4222-8333-444455556666';
const candles = Array.from({ length: 60 }, (_, i) => ({ symbol: 'X', interval: '5m', timestamp: new Date(at(i)), open: 100, high: 101 + i, low: 99 - i / 100, close: 100, volume: 1 })) as Candle[];
const setup = (over: Partial<SetupView> = {}): SetupView => ({
  id: 'rec', agent: 'Institutional Stock Trader', strategy: 'S', symbol: 'X', timeframe: '5m', side: 'long', decidedAt: new Date(at(40) + 320_000).toISOString(), candleAt: new Date(at(40)).toISOString(), prices: true,
  steps: [
    { key: 'bigger_picture', label: 'Bigger picture', result: 'pass', text: '', at: null },
    { key: 'liquidity', label: 'Liquidity', result: 'pass', text: '', at: at(20), points: [at(20), at(25)], price: 100, to: at(30) },
    { key: 'sweep', label: 'Sweep', result: 'pass', text: '', at: at(30), price: 98 },
    { key: 'structure', label: 'Break of structure', result: 'pass', text: '', at: at(24), to: at(34), price: 105 },
    { key: 'gap', label: 'Fair value gap', result: 'not_assessed', text: '', at: null },
    { key: 'order_block', label: 'Order block', result: 'pass', text: '', at: at(31), top: 101.6, bottom: 100.3 },
    { key: 'return', label: 'Return to the block', result: 'pass', text: '', at: at(40) },
  ],
  plan: { entry: 102, stop: 97.6, target: 115.2 }, contract: null, proof: null,
  live: { status: 'open', quantity: 10, entry: 102.05, entryAt: new Date(at(41) + 20_000).toISOString(), stop: 97.6, exit: null, exitAt: null, exitReason: null, realizedPnl: null }, ...over,
});

describe('the link from a trade to its chart', () => {
  it('an agent’s trade carries its setup, a trade of one’s own does not', () => {
    expect(orderChart(ID, 'NIFTY:20261229:24000:CE', { source: 'AGENT' })).toBe(`/trade?symbol=NIFTY&strike=24000&type=CE&expiry=2026-12-29&setup=order%3A${ID}`);
    expect(orderChart(ID, 'M&M', { source: 'MANUAL' })).toBe(chartHref('M&M'));
    expect(orderChart(ID, 'X', { source: 'MANUAL', closedBySystem: 'SQUARE_OFF' })).toContain('setup=order');
    expect(positionChart({ id: ID, symbol: 'X', agent: null })).toBe('/trade?symbol=X');
    expect(positionChart({ id: ID, symbol: 'X', agent: { id: 'a', name: 'A', status: 'Monitoring', quantity: 1 } })).toContain(`setup=position%3A${ID}`);
  });
  it('the page reads it back, and nothing else', () => {
    expect(readTrade(new URLSearchParams(`symbol=X&setup=order:${ID}`)).setup).toEqual({ kind: 'order', id: ID });
    for (const bad of ['', 'order:1', `user:${ID}`, `order:${ID}/../x`, `order:${ID}x`]) expect(readSetupRef(bad)).toBeNull();
  });
});

describe('the drawing', () => {
  it('draws each step at its own place, in the order it happened, then the position', () => {
    const d = setupDrawings(setup(), candles);
    expect(d.map((x) => x.label ?? x.kind)).toEqual(['dots', 'Liquidity', 'Sweep', 'Break of structure', 'Order block', 'Return', 'Long Position, target 115.20 (+12.9%)', 'Stop 97.60 (−4.4%)', 'level']);
    expect(new Set(d.map((x) => x.source))).toEqual(new Set([SETUP_SOURCE]));
    expect(new Set(d.map((x) => x.id)).size).toBe(d.length);
    expect(d.find((x) => x.label === 'Order block')).toMatchObject({ kind: 'zone', top: 101.6, bottom: 100.3, startTime: at(31) / 1000, endTime: at(40) / 1000 });
    expect(d.find((x) => x.label?.includes('target'))).toMatchObject({ top: 115.2, bottom: 102.05, startTime: at(41) / 1000, endTime: null, direction: 'bullish' });
    expect(d.find((x) => x.label?.startsWith('Stop'))).toMatchObject({ top: 102.05, bottom: 97.6, direction: 'bearish' });
  });
  it('a short has its target below and its stop above', () => {
    const d = setupDrawings(setup({ side: 'short', plan: { entry: 102, stop: 106, target: 90 }, live: { ...setup().live!, stop: 106 } }), candles);
    expect(d.find((x) => x.label?.includes('target'))).toMatchObject({ top: 102.05, bottom: 90 });
    expect(d.find((x) => x.label?.startsWith('Stop'))).toMatchObject({ top: 106, bottom: 102.05 });
    expect(d.some((x) => x.label === 'Short Position, target 90.00 (−11.8%)')).toBe(true);
  });
  it('the reward stands against the risk, and a level on the wrong side gives no number', () => {
    expect(reward({ entry: 100, stop: 95, target: 115 }, true)).toBe(3);
    expect(reward({ entry: 100, stop: 104, target: 90 }, false)).toBe(2.5);
    for (const p of [null, { entry: 100, stop: null, target: 110 }, { entry: 100, stop: 95, target: null }, { entry: 100, stop: 101, target: 110 }, { entry: 100, stop: 95, target: 99 }]) expect(reward(p, true)).toBeNull();
  });
  it('a closed trade ends at its exit, and a moved stop is shown', () => {
    const live = setup().live!;
    const shut = setupDrawings(setup({ live: { ...live, status: 'closed', exit: 115.2, exitAt: new Date(at(50)).toISOString() } }), candles);
    expect(shut.find((x) => x.label?.includes('target'))).toMatchObject({ endTime: at(50) / 1000 });
    expect(shut.slice(-2).map((x) => x.label)).toEqual(['Long Position, entry 102.05', 'Closed at 115.20']);
    expect(setupDrawings(setup({ live: { ...live, stop: 101 } }), candles).at(-1)!.label).toBe('Stop now 101.00');
  });
  it('a step whose candle is not on the chart is left out, never moved', () => {
    const d = setupDrawings(setup(), candles.slice(33));
    expect(d.some((x) => x.label === 'Order block' || x.label === 'Sweep')).toBe(false);
    expect(d.some((x) => x.label === 'Return')).toBe(true);
    expect(setupDrawings(setup(), [])).toEqual([]);
    expect(setupRange(setup(), [])).toBeNull();
  });
  it('leaves room on the right for a position that has just been opened', () => {
    const r = setupRange(setup(), candles.slice(0, 42))!;
    expect(r.from).toBe(at(8) / 1000);
    expect(r.to).toBeGreaterThan(at(41 + 8) / 1000 - 1);
  });
  it('the position keeps its name when its target is above the chart and a moment stands beside the entry', () => {
    const s = setup({ contract: { symbol: 'X:20261229:100:CE', optionType: 'CE', strike: 100, expiry: '2026-12-29', plan: { entry: 10, stop: 8, target: 15 } }, live: { ...setup().live!, entry: 10, stop: 8 } });
    // Prices 7 to 11 are in sight, so the target of 15 is not; the return stands one bar before the entry.
    const view: DrawingViewport = { timeToX: (t) => ((t - at(0) / 1000) / 300) * 12, priceToY: (p) => (11 - p) * 100, paneWidth: 1000, paneHeight: 400 };
    const named = layoutDrawingLabels(contractDrawings(s, candles), view, (t) => ({ width: t.length * 6, height: 10 }));
    const by = (words: string) => named.find((l) => l.text.startsWith(words))!;
    expect(by('Long Position, target 15.00 (+50.0%)').box.y).toBe(0);
    expect(by('Return to the block').box.y).toBeGreaterThan(by('Long Position').box.y + by('Long Position').box.h - 1);
    expect(by('Stop 8.00')).toBeDefined();
  });
  it('without the right to the agent’s prices only moments and the own fill are drawn', () => {
    const hidden = setup({ prices: false, plan: null, steps: setup().steps.map(({ price: _p, top: _t, bottom: _b, ...s }) => s) });
    const d = setupDrawings(hidden, candles);
    expect(new Set(d.map((x) => x.kind))).toEqual(new Set(['mark', 'level']));
    expect(d.find((x) => x.kind === 'level')).toMatchObject({ price: 102.05 });
    // the candle that broke structure, not the swing before it
    expect(d.find((x) => x.label === 'Break of structure')).toMatchObject({ time: at(34) / 1000 });
  });
  it('an option: the position in premium on its own chart, no index price anywhere on it', () => {
    const s = setup({ side: 'short', contract: { symbol: 'X:20261229:100:PE', optionType: 'PE', strike: 100, expiry: '2026-12-29', plan: { entry: 10, stop: 8, target: 15 } }, live: { ...setup().live!, entry: 10.05, stop: 8 } });
    const own = contractDrawings(s, candles);
    expect(own.filter((x) => x.kind === 'mark').map((x) => x.label)).toEqual(['Sweep', 'Break of structure', 'Return to the block']);
    expect(own.find((x) => x.label?.includes('target'))).toMatchObject({ top: 15, bottom: 10.05 }); // a put is bought, so it is a long position
    expect(JSON.stringify(own)).not.toMatch(/97\.6|115\.2|101\.6/);
    expect(setupDrawings(s, candles).find((x) => x.label?.includes('entry'))).toMatchObject({ price: 102 }); // the index, at its own price
  });
});
