import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { placeOrderWithDiscipline } from '@/lib/discipline';
import { exitPosition, placeOrder, sellHolding, type PlaceOrderRequest } from '@/lib/oms';

/** What left the page: the address and the key of each request. The network is the only thing replaced. */
const sent: Array<{ path: string; key: string | undefined }> = [];
let network: 'lost' | 'refused' | 'up' = 'up';
const answers = { up: () => new Response('{"id":"o1","status":"FILLED"}', { status: 201 }), refused: () => new Response('{"message":"Too many requests"}', { status: 429 }) };

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  network = 'up';
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ path: new URL(url, 'http://test').pathname, key: (JSON.parse(String(init.body ?? '{}')) as { idempotencyKey?: string }).idempotencyKey });
    if (network === 'lost') throw new TypeError('Failed to fetch');
    return answers[network]();
  });
});
afterEach(() => {
  // Nothing of one test is remembered in the next.
  vi.advanceTimersByTime(60 * 60_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const order: PlaceOrderRequest = { symbol: 'TESTONE', side: 'BUY', type: 'MARKET', quantity: 1 };
const keys = () => sent.map((s) => s.key);
const lost = async (send: () => Promise<unknown>) => { network = 'lost'; await expect(send()).rejects.toBeInstanceOf(TypeError); };

describe('an order that is sent again', () => {
  it('has a key of its own each time while answers arrive', async () => {
    await placeOrder(order);
    await placeOrder(order);
    expect(keys()[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('keeps its key after a lost answer, until one arrives', async () => {
    await lost(() => placeOrderWithDiscipline(order));
    await lost(() => placeOrderWithDiscipline(order));
    network = 'up';
    await placeOrderWithDiscipline(order);
    await placeOrderWithDiscipline(order);
    const [a, b, c, d] = keys();
    expect([b, c]).toEqual([a, a]);
    expect(d).not.toBe(a);
  });

  it('keeps it also when a refusal comes in between: that says nothing about the first one', async () => {
    await lost(() => placeOrder(order));
    network = 'refused';
    await expect(placeOrder(order)).rejects.toBeInstanceOf(ApiError);
    network = 'up';
    await placeOrder(order);
    expect(keys()[0]).toBeTruthy();
    expect(new Set(keys()).size).toBe(1);
  });

  it('is the same order with the reason that a limit asked for', async () => {
    await lost(() => placeOrderWithDiscipline(order));
    network = 'up';
    await placeOrderWithDiscipline({ ...order, overrideToken: 't', overrideReason: 'because' });
    expect(keys()[0]).toBeTruthy();
    expect(keys()[1]).toBe(keys()[0]);
  });

  it('is another order when anything about it is different', async () => {
    await lost(() => placeOrder(order));
    network = 'up';
    await placeOrder({ ...order, quantity: 2 });
    await placeOrder({ ...order, side: 'SELL' });
    expect(new Set(keys()).size).toBe(3);
  });

  it('is a new order when the person comes back to it much later', async () => {
    await lost(() => placeOrder(order));
    vi.advanceTimersByTime(6 * 60_000);
    network = 'up';
    await placeOrder(order);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('covers closing a part of a position and selling settled shares', async () => {
    await lost(() => exitPosition('i1', 'CNC', 4));
    await lost(() => sellHolding('i1', 4));
    network = 'up';
    await exitPosition('i1', 'CNC', 4);
    await sellHolding('i1', 4);
    const [exit, sale, exitAgain, saleAgain] = keys();
    expect(exit).toBeTruthy();
    expect(exitAgain).toBe(exit);
    expect(saleAgain).toBe(sale);
    expect(sale).not.toBe(exit);
  });

  it('closes all of a position without a key: what was bought back later must close too', async () => {
    await exitPosition('i1', 'CNC');
    expect(keys()).toEqual([undefined]);
  });
});
