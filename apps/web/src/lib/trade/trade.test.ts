import { describe, expect, it } from 'vitest';
import { INDICATOR_GROUPS, inGroups } from '../charts/vela/useIndicators';
import type { DhanOptionLeg } from '../dhanLiveFeed';
import { legPriceText } from '../learning/describe';
import { payoffAt, profileOf } from '../learning/payoff';
import type { ResolvedLeg } from '../learning/types';
import { addLeg, MOST_LEGS, type BasketLeg } from '../store/strategyBasketStore';
import { contractTitle, readTrade } from './address';
import { chainRows, chainSummary, contractNotes, legOf, madeOf, nearestStrike } from './chain';
import { FIRST_LAYOUT, LAYOUTS, SIDE, TRADE_PANELS, layoutOf, movePanel, openPanel, panelsAt, readLayout, resizeSide } from './layout';

const NOW = Date.parse('2026-12-24T05:00:00Z');
const read = (q: string) => readTrade(new URLSearchParams(q), NOW);

describe('what the address shows', () => {
  it('opens the chart of NIFTY without a question', () => {
    expect(read('')).toMatchObject({ symbol: 'NIFTY', view: 'charts', contract: null, side: null, ordering: false, layouts: false });
  });
  it('keeps the older words for the same place', () => {
    expect(read('view=depth').view).toBe('details');
    expect(read('view=markets').view).toBe('details');
    expect(read('view=optionChain').view).toBe('optionChain');
    expect(read('view=<script>').view).toBe('charts');
  });
  it('reads a contract and names it as the order engine does', () => {
    const { contract } = read('symbol=NIFTY&strike=9000&type=CE&expiry=2026-12-31&action=sell');
    expect(contract).toMatchObject({ strike: 9000, type: 'CE', expiry: '2026-12-31', orderSymbol: 'NIFTY:20261231:9000:CE' });
    expect(contractTitle('NIFTY', contract!)).toBe('NIFTY 31 Dec 9,000 Call');
  });
  it('never invents an expiry: without a real one there is nothing to order', () => {
    for (const day of ['', '28 Jul', '2026-99-99']) expect(read(`strike=100&type=PE&expiry=${day}`).contract).toMatchObject({ expiry: null, orderSymbol: null, daysLeft: null });
  });
  it('ignores half a contract and a symbol that is none', () => {
    expect(read('strike=abc&type=CE').contract).toBeNull();
    expect(read('strike=100').contract).toBeNull();
    expect(read('symbol=%3Cimg%3E').symbol).toBe('NIFTY');
    expect(read('symbol=M%26M').symbol).toBe('M&M');
  });
});

describe('layouts', () => {
  it('there are the six of the board, and each has the chart', () => {
    expect(LAYOUTS.map((l) => l.name)).toEqual(['Scalping', 'Swing', 'Options', 'Learning', 'Research', 'Minimal']);
    for (const l of LAYOUTS) expect(panelsAt(layoutOf(l.id), 'main').map((p) => p.kind)).toEqual(['chart']);
  });
  it('every panel is in every layout once, open or closed', () => {
    for (const l of LAYOUTS) expect(layoutOf(l.id).panels.map((p) => p.kind).sort()).toEqual(Object.keys(TRADE_PANELS).sort());
  });
  it('closing and opening again brings a panel to its place', () => {
    const closed = openPanel(layoutOf('swing'), 'news', false);
    expect(closed.changed).toBe(true);
    expect(panelsAt(closed, 'right').map((p) => p.kind)).toEqual(['orderTicket', 'sentinel']);
    expect(panelsAt(openPanel(closed, 'news', true), 'right').map((p) => p.kind)).toEqual(['orderTicket', 'sentinel', 'news']);
  });
  it('moves before another panel, to another place, and never the chart', () => {
    const l = layoutOf('swing');
    expect(panelsAt(movePanel(l, 'news', 'right', 'orderTicket'), 'right').map((p) => p.kind)).toEqual(['news', 'orderTicket', 'sentinel']);
    const moved = movePanel(l, 'news', 'below');
    expect(panelsAt(moved, 'below').map((p) => p.kind)).toEqual(['blotter', 'news']);
    expect(panelsAt(moved, 'right').map((p) => p.kind)).toEqual(['orderTicket', 'sentinel']);
    expect(movePanel(l, 'chart', 'right')).toBe(l);
    expect(movePanel(l, 'news', 'main')).toBe(l);
  });
  it('the narrow column has bounds', () => {
    expect(resizeSide(layoutOf('swing'), 9999).side).toBe(SIDE.max);
    expect(resizeSide(layoutOf('swing'), 1).side).toBe(SIDE.min);
  });
  it('reads back what it wrote, and refuses what is not a layout', () => {
    const l = resizeSide(movePanel(layoutOf('research'), 'watchlist', 'middle'), 400);
    expect(readLayout(JSON.parse(JSON.stringify(l)))).toEqual(l);
    for (const bad of [null, 'x', {}, { id: 'mine', panels: [] }, { id: 'swing' }]) expect(readLayout(bad)).toBeNull();
    const odd = readLayout({ id: FIRST_LAYOUT, side: 'wide', panels: [{ kind: 'broker', place: 'right', order: 0, open: true }, { kind: 'chart', place: 'right', order: 0, open: true }, null] })!;
    expect(odd.side).toBe(SIDE.normal);
    expect(odd.panels.filter((p) => p.open)).toEqual([{ kind: 'chart', place: 'main', order: 0, open: true }]);
  });
});

const leg = (over: Partial<DhanOptionLeg>): DhanOptionLeg => ({ ltp: 100, previousClose: 80, oi: 1000, previousOi: 500, volume: 10, previousVolume: 5, iv: 12, bid: 0, ask: 0, delta: 0.5, theta: -9, gamma: 0.002, vega: 4, ...over });

describe('the option chain', () => {
  it('what was not sent is missing and never zero', () => {
    expect(legOf(null)).toBeNull();
    expect(legOf(leg({ ltp: 0, iv: 0, delta: null }))).toMatchObject({ price: null, changePct: null, iv: null, delta: null });
    expect(legOf(leg({ previousClose: 0 }))!.changePct).toBeNull();
    expect(legOf(leg({}))).toMatchObject({ price: 100, changePct: 25, oiChangePct: 100 });
  });
  const rows = chainRows({ spot: 9010, strikes: [{ strike: 8900, ce: leg({ oi: 10 }), pe: leg({ oi: 300 }) }, { strike: 9000, ce: leg({ oi: 200 }), pe: leg({ oi: 100 }) }, { strike: 9100, ce: leg({ oi: 300, iv: 18 }), pe: null }] });
  it('finds the strike at the price', () => {
    expect(nearestStrike(rows, 9010)).toBe(9000);
    expect(nearestStrike(rows, null)).toBeNull();
    expect(nearestStrike([], 9010)).toBeNull();
  });
  it('sums up', () => {
    const s = chainSummary(rows);
    expect(s.putCall).toBeCloseTo(400 / 510);
    expect(s.maxPain).toBe(9000);
    expect(s.iv).toBeCloseTo((12 * 4 + 18) / 5);
    expect(chainSummary([])).toEqual({ putCall: null, maxPain: null, iv: null });
  });
  it('says what a price is made of', () => {
    expect(madeOf({ strike: 9000, type: 'CE' }, 96.4, 9000.44)).toMatchObject({ breakEven: 9096.4 });
    expect(madeOf({ strike: 9000, type: 'CE' }, 96.4, 9000.44).intrinsic).toBeCloseTo(0.44);
    expect(madeOf({ strike: 9000, type: 'PE' }, 50, 8900)).toEqual({ intrinsic: 100, time: null, breakEven: 8950 });
    expect(madeOf({ strike: 9000, type: 'PE' }, null, null)).toEqual({ intrinsic: null, time: null, breakEven: null });
  });
  it('describes a contract without telling anybody what to do', () => {
    const notes = contractNotes('it', 'NIFTY', legOf(leg({ delta: -0.4, iv: 20 }))!, 12);
    expect(notes).toHaveLength(3);
    expect(notes.join(' ')).not.toMatch(/\b(buy|sell|enter|exit|target|stop|cheap|expensive|should)\b/i);
    expect(notes[2]).toContain('the other way');
    expect(contractNotes('it', 'NIFTY', legOf(leg({ iv: 0, previousOi: 0, delta: null }))!, null)).toEqual([]);
  });
});

describe('the strategy basket', () => {
  const part = (strike: number, over: Partial<BasketLeg> = {}): BasketLeg => ({ symbol: 'NIFTY', expiry: '2026-12-31', strike, type: 'CE', side: 'BUY', ...over });
  it('holds parts of one expiry, each once, and not without end', () => {
    expect(addLeg([part(9000)], part(9000, { side: 'SELL' }))).toHaveLength(1);
    expect(addLeg([part(9000)], part(9100, { expiry: '2027-01-07' }))).toEqual([part(9100, { expiry: '2027-01-07' })]);
    const full = Array.from({ length: MOST_LEGS }, (_, i) => part(9000 + i));
    expect(addLeg(full, part(1))).toHaveLength(MOST_LEGS);
  });
  it('gives the figures of the board for a bull call spread', () => {
    const l = (action: 'BUY' | 'SELL', strikePrice: number, premium: number): ResolvedLeg => ({ action, kind: 'CE', strike: '', strikeOffset: 0, ratio: 1, expiry: 'near', strikePrice, premium });
    const legs = [l('BUY', 9000, 96.82), l('SELL', 9100, 49.64)];
    const p = profileOf(legs, 9000.44, 100);
    expect(p.netPremium * 65).toBeCloseTo(-3066.7, 1);
    expect(p.maxProfit! * 65).toBeCloseTo(3433.3, 1);
    expect(p.maxLoss! * 65).toBeCloseTo(-3066.7, 1);
    expect(p.breakevens[0]).toBeCloseTo(9047.18, 0);
    expect(payoffAt(legs, 9200, 9000)).toBeCloseTo(52.82);
  });
  it('names only the ends of a stretch that neither gains nor loses', () => {
    const l = (action: 'BUY' | 'SELL', kind: 'CE' | 'PE', strikePrice: number): ResolvedLeg => ({ action, kind, strike: '', strikeOffset: 0, ratio: 1, expiry: 'near', strikePrice, premium: 0 });
    const condor = profileOf([l('SELL', 'CE', 9100), l('BUY', 'CE', 9200), l('SELL', 'PE', 8900), l('BUY', 'PE', 8800)], 9000, 50);
    expect(condor.breakevens).toHaveLength(2);
    expect(Math.abs(condor.breakevens[0]! - 8900)).toBeLessThan(5);
    expect(Math.abs(condor.breakevens[1]! - 9100)).toBeLessThan(5);
    const call = profileOf([l('BUY', 'CE', 9000)], 9000, 50);
    expect(call.breakevens).toHaveLength(1);
    expect(Math.abs(call.breakevens[0]! - 9000)).toBeLessThan(5);
  });
  it('shows a worthless option as 0, never at the price of the share', () => {
    const l = (kind: ResolvedLeg['kind'], premium: number): ResolvedLeg => ({ action: 'BUY', kind, strike: '', strikeOffset: 0, ratio: 1, expiry: 'near', strikePrice: 9100, premium });
    expect(legPriceText(l('CE', 0), 9000)).toBe('0.00');
    expect(legPriceText(l('PE', 49.64), 9000)).toBe('49.64');
    expect(legPriceText(l('FUT', 0), 9000)).toBe('₹9,000');
  });
});

describe('the groups of indicators', () => {
  it('names each indicator once, and loses none the chart may add later', () => {
    const types = INDICATOR_GROUPS.flatMap((g) => g.types);
    expect(new Set(types).size).toBe(types.length);
    const all = [...types, 'new-one'].map((type) => ({ type, title: type }));
    const groups = inGroups(all);
    expect(groups.flatMap((g) => g.items)).toHaveLength(all.length);
    expect(groups[groups.length - 1]).toMatchObject({ name: 'Others', items: [{ type: 'new-one' }] });
  });
  it('finds by name', () => {
    const hit = inGroups([{ type: 'rsi', title: 'Relative Strength Index' }, { type: 'volume', title: 'Volume' }], 'strength');
    expect(hit).toEqual([{ name: 'Momentum', items: [{ type: 'rsi', title: 'Relative Strength Index' }] }]);
  });
});
