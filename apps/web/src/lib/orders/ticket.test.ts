import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import type { OrderDto, PositionDto } from '@/lib/oms';
import { MARGIN_RATES, answerOf, closesOnly, failureOf, heldOf, marginOf, type Draft } from './ticket';

const draft = (over: Partial<Draft> = {}): Draft => ({ side: 'BUY', type: 'MARKET', product: 'MIS', quantity: 65, price: 100, ...over });
const order = (over: Partial<OrderDto>): OrderDto => ({ id: 'o', instrumentId: 'i', side: 'BUY', type: 'MARKET', validity: 'DAY', productType: 'MIS', status: 'FILLED', quantity: 65, filledQuantity: 65, price: null, triggerPrice: null, avgFillPrice: '9000.44', charges: '0', rejectReason: null, placedAt: '', source: 'MANUAL', ...over });

describe('the money an order needs', () => {
  it('uses the rates of the server', () => {
    const server = readFileSync(join(__dirname, '../../../../../services/api/src/sim/order.service.ts'), 'utf8');
    const rate = (name: string) => Number(new RegExp(`${name} = ([\\d.]+);`).exec(server)?.[1]);
    expect(MARGIN_RATES).toEqual({ shortOption: rate('SHORT_OPTION_MARGIN_RATE'), future: rate('FUTURES_MARGIN_RATE'), intraday: rate('INTRADAY_EQUITY_MARGIN_RATE') });
  });
  it('by product, by contract and by side', () => {
    expect(marginOf(draft())).toBeCloseTo(1300);
    expect(marginOf(draft({ product: 'CNC' }))).toBe(6500);
    expect(marginOf(draft({ strike: 9000 }))).toBe(6500);
    // The price of a sold option is received; the money held back is a share of what lies under it.
    expect(marginOf(draft({ strike: 9000, side: 'SELL', under: 9010 }))).toBeCloseTo(9010 * 65 * 0.13);
    expect(marginOf(draft({ strike: 9000, side: 'SELL' }))).toBeCloseTo(9000 * 65 * 0.13);
  });
  it('is not known without a price or a quantity', () => {
    expect(marginOf(draft({ price: null }))).toBeNull();
    expect(marginOf(draft({ quantity: 0 }))).toBeNull();
  });
  it('is nothing for an order that only closes, and full for one that turns', () => {
    expect(closesOnly(65, { side: 'SELL', quantity: 65 })).toBe(true);
    expect(closesOnly(-65, { side: 'BUY', quantity: 65 })).toBe(true);
    expect(closesOnly(65, { side: 'SELL', quantity: 130 })).toBe(false);
    expect(closesOnly(65, { side: 'BUY', quantity: 65 })).toBe(false);
    expect(marginOf(draft({ side: 'SELL', strike: 9000 }), 65)).toBe(0);
  });
  it('counts only the position of the same contract and product', () => {
    const p = { symbol: 'NIFTY', productType: 'MIS', positionStatus: 'OPEN', quantity: -65 } as PositionDto;
    expect(heldOf([p], 'NIFTY', 'MIS')).toBe(-65);
    expect(heldOf([p], 'NIFTY', 'CNC')).toBe(0);
    expect(heldOf([{ ...p, positionStatus: 'CLOSED' }], 'NIFTY', 'MIS')).toBe(0);
    expect(heldOf(undefined, 'NIFTY', 'MIS')).toBe(0);
  });
});

describe('the answer in words', () => {
  it('filled, waiting, refused', () => {
    expect(answerOf(order({}), 'NIFTY', 100, 100)).toEqual({ kind: 'filled', text: 'Bought 65 NIFTY at 9,000.44 on paper.' });
    expect(answerOf(order({ status: 'OPEN', type: 'LIMIT', price: '8950', side: 'SELL' }), 'NIFTY', 1, 1)).toMatchObject({ kind: 'waiting', text: expect.stringContaining('sell 65 at 8,950.00') });
    const refused = answerOf(order({ status: 'REJECTED', rejectReason: 'Insufficient margin' }), 'NIFTY', 585029, 320400);
    expect(refused).toMatchObject({ kind: 'refused', lessHelps: true });
    expect(refused.text).toMatch(/needs about ₹5,85,029 and ₹3,20,400 is available/);
    expect(answerOf(order({ status: 'REJECTED', rejectReason: 'Something else' }), 'NIFTY', 1, 1)).toEqual({ kind: 'refused', lessHelps: false, text: 'Not placed. Something else.' });
  });
  it('without an answer it does not say that nothing happened', () => {
    expect(failureOf(new TypeError('Failed to fetch')).kind).toBe('unknown');
    expect(failureOf(new ApiError('Internal server error', 500)).kind).toBe('unknown');
    expect(failureOf(new ApiError('No live quote for "NIFTY" right now', 404))).toMatchObject({ kind: 'refused', text: 'Not placed. No live quote for "NIFTY" right now.' });
  });
});

describe('an order that had arrived already', () => {
  it('is shown as what it is, and that no second one was placed', () => {
    for (const status of ['FILLED', 'OPEN'] as const) {
      const words = (over: Partial<OrderDto>) => answerOf(order({ status, ...over }), 'TESTONE', null, null).text;
      expect(words({ alreadyPlaced: true })).toBe(`${words({})} It had arrived the first time, so no second order was placed.`);
    }
  });
});
