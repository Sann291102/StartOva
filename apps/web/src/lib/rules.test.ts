import { describe, expect, it } from 'vitest';
import { planLine } from './query/usePlanLine';
import { lastPriceTime } from './markets/lastPriceTime';
import { marketState } from '@/components/shell/Ticker';
import { activeNavHref } from '@/components/shell/nav-config';
import { hoursText, minutesFrom, pauseEnd, pauseFrom, pauseText, rulesLine, summary, usedText, wholeFrom } from './rules';

/** The words of the frame: rules, plan, prices and the open menu entry. */
describe('trading rules in words', () => {
  it.each([['4', 240], ['2.5', 150], ['2,5', 150], ['0.6', 30], ['24', 1440], ['0', null], ['25', null], ['', null], ['two', null]])('%j hours are %s minutes', (typed, minutes) => {
    expect(minutesFrom(typed)).toBe(minutes);
  });
  it.each([['10,000', 10_000], ['₹1,00,000', 100_000], ['7', 7], ['0', null], ['-5', null], ['1.5', null], ['501', 501]])('%j is %s', (typed, n) => {
    expect(wholeFrom(typed, 100_000_000)).toBe(n);
  });
  it('says hours the way people do', () => {
    expect([30, 60, 150, 240, 45, 1440].map(hoursText)).toEqual(['0.5 hours', '1 hour', '2.5 hours', '4 hours', '45 min', 'Full day']);
    expect([50, 125, 220].map(usedText)).toEqual(['50 min', '2 h 05 min', '3 h 40 min']);
    expect(summary({ maxMinutes: 240, maxTrades: 1, maxLoss: 10_000, targetProfit: null })).toBe('4 hours, 1 trade, ₹10,000 loss');
  });
});

describe('the rules line', () => {
  const line = (elapsedMinutes: number, tradesTaken: number, realizedPnl: number, breachedLimits: never[] | string[] = []) =>
    rulesLine({ maxMinutes: 240, maxTrades: 10, maxLoss: 10_000, pausedUntil: null, budget: { elapsedMinutes, tradesTaken, realizedPnl, breachedLimits } as never });
  it.each([
    [line(50, 2, -1250), 'Your rules are on', false],
    [line(50, 2, 9_999), 'Your rules are on', false],
    [line(220, 9, -4100), 'One trade left today', true],
    [line(50, 2, -8_500), '₹1,500 of loss left', true],
    [line(220, 2, 0), '20 min left today', true],
    [line(125, 6, -10_000, ['MAX_LOSS', 'MAX_TRADES']), 'Your loss limit is reached', true],
  ])('%# says what matters now', (got, title, amber) => {
    expect(got).toMatchObject({ title, amber });
  });
  it('says the pause before anything else, until the minute at which an order passes', () => {
    const budget = { elapsedMinutes: 50, tradesTaken: 10, realizedPnl: -10_000, breachedLimits: ['MAX_LOSS', 'MAX_TRADES'] } as never;
    expect(rulesLine({ maxMinutes: 240, maxTrades: 10, maxLoss: 10_000, pausedUntil: '2026-12-24T06:12:10.000Z', budget })).toMatchObject({ title: 'Paused after a loss until 11:43', amber: true });
    expect(pauseEnd('2026-12-24T06:12:00.000Z')).toBe('11:42');
  });
  it.each([['15', 15], [' 7 ', 7], ['0', 0], ['240', 240], ['241', null], ['', null], ['2.5', null], ['-5', null], ['ten', null]])('a pause typed as %j is %s', (typed, minutes) => {
    expect(pauseFrom(typed)).toBe(minutes);
  });
  it('calls no pause by its name', () => {
    expect([0, 15].map(pauseText)).toEqual(['No pause', '15 min']);
  });
  it('a gain is not a loss', () => {
    expect(line(50, 2, 5000).meters[2]).toMatchObject({ used: '₹0', share: 0 });
  });
});

describe('the frame', () => {
  const pass = { plan: 'StartOva Intelligence — 30-day pass', isAddOn: false, state: 'active', renewal: 'manual', remainingSeconds: 21 * 86_400 + 5 } as const;
  it('names the plan and the days the server counted', () => {
    expect(planLine([pass]).text).toBe('Intelligence, 21 days left');
    expect(planLine([{ ...pass, remainingSeconds: 3600 }]).text).toBe('Intelligence, last day');
    expect(planLine([{ ...pass, renewal: 'auto' }]).text).toBe('Intelligence');
    expect(planLine([{ ...pass, plan: 'StartOva Intelligence Basic', waitsUntil: '2027-02-01T00:00:00Z' }, { ...pass, plan: 'StartOva Intelligence Gold' }]).text).toBe('Intelligence Gold, 21 days left');
    expect(planLine([{ ...pass, state: 'expired' }])).toEqual({ text: 'See plans', href: '/intelligence/plans' });
  });

  it('says "live" only for prices that are', () => {
    const live = { delayed: false, warmingUp: false, badge: null };
    const late = { delayed: true, warmingUp: false, badge: 'Delayed 15 min' };
    const words = (...a: Parameters<typeof marketState>) => marketState(...a).map((t) => t.text);
    expect(words('live', live)).toEqual(['Market live']);
    expect(words('live', late)).toEqual(['Market open', 'Delayed 15 min']);
    expect(words('closed', late)).toEqual(['Market closed', 'Delayed 15 min']);
    expect(words('unreachable', { ...late, warmingUp: true, badge: 'Delayed prices starting' })).toEqual(['Delayed prices starting']);
    expect(words('unreachable', late)).toEqual(['Prices unavailable']);
  });

  it('gives the time of the newest price, from the feed', () => {
    const now = new Date('2026-12-23T10:00:00Z');
    const q = (ltp: number | null, updatedAt: string | null) => ({ ltp, updatedAt });
    expect(lastPriceTime([q(1, '2026-12-23T09:01:00Z'), q(2, '2026-12-23T09:02:00Z'), q(null, '2026-12-23T09:30:00Z')], now)).toBe('14:32');
    expect(lastPriceTime([q(1, '2026-12-22T10:00:00Z')], now)).toBe('15:30, 22 Dec');
    expect([lastPriceTime(null), lastPriceTime([]), lastPriceTime([q(1, null)])]).toEqual([null, null, null]);
  });

  it('lights one entry of the menu', () => {
    expect(['/settings/account', '/discipline', '/intelligence/plans', '/more'].map(activeNavHref)).toEqual(['/settings', '/trade', '/intelligence', undefined]);
  });
});
