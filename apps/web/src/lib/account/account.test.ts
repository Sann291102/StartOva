import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import type { HoldingDto, OrderDto, PerformanceOverview, PortfolioSummary, PositionDto, TradeDto } from '@/lib/oms';
import { chartHref } from './chart-href';
import { against, bestAndWorst, firstDay, reportCsv, sharesOf } from './overview';
import { exitChanges, levelNote, linesOf, marginAfter, ownExits, partOf, readLevel, storyOf, wrongCount } from './position';
import { Refused, said } from './said';
import { moment, openerOf, priceOf, whoOf } from './words';

const position = (over: Partial<PositionDto> = {}): PositionDto => ({ id: 'p', instrumentId: 'i', symbol: 'METAL02', displayName: 'METAL02', productType: 'MIS', quantity: 25, avgPrice: 2277.53, currentPrice: 2300.53, unrealizedPnl: 575, realizedPnl: 0, dailyPnl: 575, mtmChangeToday: 575, mtm: 575, positionValue: 57_513, marginUsed: 11_480, positionStatus: 'OPEN', priceStatus: 'live', lotSize: 1, agent: null, ...over });
const order = (over: Partial<OrderDto> = {}): OrderDto => ({ id: 'o', instrumentId: 'i', instrument: { symbol: 'METAL02', displayName: 'METAL02', lotSize: 1 }, side: 'SELL', type: 'LIMIT', validity: 'DAY', productType: 'MIS', status: 'OPEN', quantity: 25, filledQuantity: 0, price: '2359.52', triggerPrice: null, avgFillPrice: null, charges: '0', marginBlocked: '0', rejectReason: null, placedAt: '2026-12-24T06:00:00.000Z', source: 'MANUAL', ...over });
const stop = (over: Partial<OrderDto> = {}) => order({ id: 's', type: 'SL_M', status: 'TRIGGER_PENDING', price: null, triggerPrice: '2238.81', ...over });
const trade = (over: Partial<TradeDto>): TradeDto => ({ id: 't', orderId: 'o1', instrumentId: 'i', side: 'BUY', quantity: 25, fillPrice: '2277.53', charges: '19', realizedPnl: null, executedAt: '2026-12-24T06:06:02.000Z', source: 'MANUAL', ...over });
const holding = (over: Partial<HoldingDto> = {}): HoldingDto => ({ id: 'h', instrumentId: 'j', symbol: 'BANK04', displayName: 'BANK04', quantity: 20, avgCost: 2340, ltp: 2413, currentValue: 48_260, investedValue: 46_800, overallPnl: 1460, overallPnlPct: 3, dayChange: 480, dayChangePct: 1, priceStatus: 'live', ...over });

describe('the own stop and exit of a position', () => {
  it('are the waiting orders that only close it', () => {
    const orders = [order(), stop(), order({ id: 'agent', source: 'AGENT' }), order({ id: 'opens', marginBlocked: '900' }), order({ id: 'more', side: 'BUY' }), order({ id: 'cnc', productType: 'CNC' }), order({ id: 'done', status: 'FILLED' }), order({ id: 'other', instrumentId: 'x' })];
    expect(ownExits(position(), orders)).toMatchObject({ stop: { id: 's' }, exit: { id: 'o' }, more: 0 });
    // The newest counts; an older one is named and left alone.
    expect(ownExits(position(), [order(), order({ id: 'new', placedAt: '2026-12-24T07:00:00.000Z' })])).toMatchObject({ exit: { id: 'new' }, more: 1 });
    expect(ownExits(position({ quantity: -25 }), [order({ side: 'BUY' })]).exit?.id).toBe('o');
  });
  it('must stand on the right side of the price, for long and for short', () => {
    const [long, short] = [position(), position({ quantity: -25 })];
    expect(readLevel('stop', '2,238.81', long)).toEqual({ level: 2238.81, wrong: null });
    expect(readLevel('stop', '2300.53', long).wrong).toMatch(/below the price, 2,300.53/);
    expect(readLevel('exit', '2290', long).wrong).toMatch(/above/);
    expect(readLevel('stop', '2290', short).wrong).toMatch(/above/);
    expect(readLevel('exit', '2290', short)).toEqual({ level: 2290, wrong: null });
    expect(readLevel('stop', ' ', long)).toEqual({ level: null, wrong: null });
    expect(readLevel('stop', '90', position({ priceStatus: 'stale' }))).toMatchObject({ level: null, wrong: expect.stringMatching(/no live price/) });
    for (const text of ['-5', '0', 'abc', '1e3', '22.333']) expect(readLevel('stop', text, long).wrong).toBe('Type a price, or leave it empty.');
  });
  it('say what they would bring, and never a level of their own', () => {
    expect(levelNote(position(), 2238.81)).toBe('You typed this. It would lose ₹968.');
    expect(levelNote(position({ quantity: -25 }), 2238.81)).toBe('You typed this. It would make ₹968.');
  });
  it('send only what changed, for all that is held', () => {
    const now = ownExits(position(), [order(), stop()]);
    expect(exitChanges(position(), now, { stop: 2238.81, exit: 2359.52 })).toEqual([]);
    expect(exitChanges(position(), now, { stop: null, exit: 2400 })).toEqual([{ do: 'cancel', kind: 'stop', id: 's' }, { do: 'change', kind: 'exit', id: 'o', level: 2400 }]);
    expect(exitChanges(position(), ownExits(position(), []), { stop: 2200, exit: null })).toEqual([{ do: 'place', kind: 'stop', level: 2200 }]);
    expect(exitChanges(position({ quantity: 50 }), now, { stop: 2238.81, exit: null })[0]).toMatchObject({ do: 'change', kind: 'stop' });
  });
});

describe('the lines on the chart', () => {
  it('are the entry, the own levels and what waits, of the open chart only', () => {
    const lines = linesOf([position(), position({ id: 'x', symbol: 'OTHER' })], [order(), stop(), order({ id: 'w', side: 'BUY', price: '2250', quantity: 10, marginBlocked: '4500' }), order({ id: 'a', source: 'AGENT' })], 'METAL02');
    expect(lines.map((l) => [l.price, l.title])).toEqual([[2277.53, 'Your entry, 25 long, +₹575'], [2238.81, 'Your own stop, −₹968'], [2359.52, 'Your own exit, +₹2,050'], [2250, 'Waiting to buy 10']]);
    expect(lines.map((l) => !!l.dashed)).toEqual([false, true, true, true]);
    expect(linesOf([position()], [], null)).toEqual([]);
  });
  it('count an own level for what it still closes', () => {
    expect(linesOf([position({ quantity: 10 })], [stop()], 'METAL02')[1]!.title).toBe('Your own stop, −₹387');
    expect(linesOf([position({ quantity: 50 })], [stop()], 'METAL02')[1]!.title).toBe('Your own stop, −₹968');
  });
});

describe('what happened to a position', () => {
  const orders = [order({ id: 'o1' }), order({ id: 'o2' }), order({ id: 'o0' })];
  it('reads back to the moment nothing was held', () => {
    const trades = [trade({ id: 't2', orderId: 'o2', quantity: 10, executedAt: '2026-12-24T07:00:00.000Z', side: 'SELL', charges: '4' }), trade({ id: 't1', quantity: 35 }), trade({ id: 't0', orderId: 'o0', side: 'SELL', executedAt: '2026-12-24T05:00:00.000Z' })];
    const story = storyOf(position(), orders, trades);
    expect(story.events.map((e) => `${e.at} ${e.text}`)).toEqual(['11:36:02 You bought 35 at 2,277.53', '12:30:00 You sold 10 at 2,277.53']);
    expect(story).toMatchObject({ charges: 23, opened: { at: '2026-12-24T06:06:02.000Z', who: 'You' } });
  });
  it('says nothing about a beginning that is not in the list', () => {
    expect(storyOf(position({ quantity: 60 }), orders, [trade({})])).toMatchObject({ opened: null, charges: null });
    expect(storyOf(position(), undefined, undefined).events).toEqual([]);
  });
});

describe('sizes and margin', () => {
  it('closes a part in whole lots', () => {
    expect([partOf({ quantity: 25, lotSize: 1 }), partOf({ quantity: -195, lotSize: 65 }), partOf({ quantity: 65, lotSize: 65 })]).toEqual([12, 65, null]);
    expect([wrongCount('12', 1, 25), wrongCount('26', 1, 25), wrongCount('60', 65), wrongCount('1.5', 1), wrongCount('', 1)]).toEqual([null, 'You hold 25.', 'It must be a multiple of 65.', 'Type a whole number.', 'Type a whole number.']);
  });
  it('gives money free when closing and takes it when adding', () => {
    expect(marginAfter(position(), 'close', 12)).toBeCloseTo(5969.6);
    expect(marginAfter(position(), 'add', 25)).toBeCloseTo(11_480 + 11_480 * (2300.53 / 2277.53));
    const call = position({ symbol: 'NIFTY:20261224:9000:CE', quantity: 65, currentPrice: 96.4, marginUsed: 5986.5 });
    // Turned around it is a sold option: a share of what lies under it, not its price.
    expect(marginAfter(call, 'reverse', 65)).toBeCloseTo(9000 * 65 * 0.13);
    expect(marginAfter({ ...call, quantity: -65 }, 'reverse', 65)).toBeCloseTo(96.4 * 65);
  });
});

describe('who, when and why', () => {
  it('names the person, the agent and the end of the day', () => {
    expect(whoOf({ source: 'MANUAL' }).who).toBe('You');
    expect(whoOf({ source: 'MANUAL', closedBySystem: 'SQUARE_OFF' }).who).toBe('Square-off');
    expect(whoOf({ source: 'MANUAL', closedBySystem: 'EXPIRY' }).who).toBe('Expiry');
    expect(whoOf({ source: 'AGENT', agentName: 'Zone agent', role: 'EXIT', exitReason: 'TARGET', closedBySystem: 'SQUARE_OFF' })).toEqual({ who: 'Agent', note: 'Zone agent, closed it: Target hit' });
    expect(openerOf(position({ agent: { id: 'z', name: 'Zone agent', status: 'Monitoring', quantity: 10 } }))).toEqual({ who: 'Agent', note: 'Zone agent, monitoring, 10 of 25' });
  });
  it('shows the price an order waits for, and only the time for today', () => {
    expect([priceOf(stop()), priceOf(order()), priceOf(order({ type: 'MARKET', price: null }))]).toEqual([2238.81, 2359.52, null]);
    const now = new Date('2026-12-24T10:00:00.000Z');
    expect([moment('2026-12-24T08:42:00.000Z', now), moment('2026-12-23T08:42:00.000Z', now), moment('2025-12-23T08:42:00.000Z', now)]).toEqual(['14:12', '23 Dec, 14:12', '23 Dec 2025, 14:12']);
  });
  it('says why an action did not work, and admits when nobody knows', () => {
    expect(said(new ApiError('reduce-only: the position is already closed or smaller than this exit', 409))).toMatch(/closed already/);
    expect(said(new ApiError('Cannot cancel an order in status FILLED', 400))).toMatch(/no longer waiting/);
    expect(said(new ApiError('Insufficient margin for this modification', 400))).toBe('Insufficient margin for this modification.');
    expect(said(new Refused('Insufficient margin'))).toBe('Insufficient margin.');
    for (const e of [new TypeError('fetch failed'), new ApiError('Internal server error', 500)]) expect(said(e)).toMatch(/not known whether it worked/);
  });
  it('opens an option as its contract', () => {
    expect(chartHref('NIFTY:20261224:9000:CE')).toBe('/trade?symbol=NIFTY&strike=9000&type=CE&expiry=2026-12-24');
    expect(chartHref('M&M')).toBe('/trade?symbol=M%26M');
  });
});

describe('the overview', () => {
  it('adds up what is held by sector, and options stand for themselves', () => {
    const shares = sharesOf([position(), position({ id: 'n', symbol: 'NIFTY:20261224:9000:CE', positionValue: 6000 }), position({ id: 'u', symbol: 'NIFTY', positionValue: 0 })], [holding(), holding({ id: 'g', symbol: 'METAL09', currentValue: 487 })], { METAL02: 'Metals', METAL09: 'Metals', BANK04: 'Banks' });
    expect(shares.map((s) => [s.name, s.value])).toEqual([['Metals', 58_000], ['Banks', 48_260], ['Options', 6000]]);
    expect(shares.reduce((a, s) => a + s.pct, 0)).toBeCloseTo(100);
    const many = Array.from({ length: 9 }, (_, i) => holding({ id: String(i), symbol: `S${i}`, currentValue: 100 - i }));
    expect(sharesOf([], many, Object.fromEntries(many.map((h) => [h.symbol, h.symbol]))).map((s) => s.name)).toEqual(['S0', 'S1', 'S2', 'S3', 'S4', '4 more']);
    expect(sharesOf([], [], {})).toEqual([]);
  });
  it('never calls an old price a move of today', () => {
    expect(bestAndWorst([position()], [holding(), holding({ id: 'l', dayChange: -30 }), holding({ id: 'old', dayChange: -900, priceStatus: 'stale' })]).map((m) => m.today)).toEqual([575, -30]);
    expect(bestAndWorst([position({ priceStatus: 'stale' })], [])).toEqual([]);
  });
  it('compares with the index only from the same first day', () => {
    const points = [{ dateKey: '2026-12-21', value: 1_000_000 }, { dateKey: '2026-12-22', value: 1_010_000 }, { dateKey: '2026-12-23', value: 990_000 }];
    const day = (d: string, close: number) => ({ timestamp: new Date(`${d}T03:45:00.000Z`), close });
    const both = against(points, [day('2026-12-18', 90), day('2026-12-21', 100), day('2026-12-23', 105)]);
    expect(both.account.map((n) => Math.round(n * 100) / 100)).toEqual([0, 1, -1]);
    expect(both.index!.map((n) => Math.round(n))).toEqual([0, 0, 5]);
    expect(against(points, [day('2026-12-22', 100)]).index).toBeNull();
    expect(against(points, null).index).toBeNull();
  });
  it('knows the first day of a range in India', () => {
    // 20:00 UTC on 31 December is already the new year in India.
    const night = new Date('2026-12-31T20:00:00.000Z');
    expect([firstDay('month', night), firstDay('year', night), firstDay('3m', night), firstDay('all', night)]).toEqual(['2027-01-01', '2027-01-01', '2026-10-02', undefined]);
  });
  it('writes a report whose figures are figures and whose names are never formulas', () => {
    const summary = { netWorth: 1_004_230, startingBalance: 1_000_000, availableBalance: 981_400, investedAmount: 5, marginUsed: 22_830, dailyPnl: -12.5, overallPnl: 4230, lifetimeCharges: 412, todaysCharges: 38 } as PortfolioSummary;
    const figures = { totalTrades: 1, winCount: 1, lossCount: 0, averageWin: 5, averageLoss: null, largestFallPct: -3.1, longestLosingRun: 0 } as PerformanceOverview;
    const csv = reportCsv(new Date('2026-12-24T10:00:00.000Z'), summary, figures, [position({ displayName: '=HYPERLINK("x")' })], [holding()], 'Date & Time,Symbol\r\nrow');
    expect(csv).toContain('"Paper value",1004230\r\n');
    expect(csv).toContain('"Result today, after charges",-12.5\r\n');
    expect(csv).toContain(`"'=HYPERLINK(""x"")","Long",25,2277.53`);
    expect(csv).toContain('"BANK04",20,2340,2413,"live",48260,1460');
    expect(csv.endsWith('"Trade history"\r\nDate & Time,Symbol\r\nrow')).toBe(true);
  });
});
