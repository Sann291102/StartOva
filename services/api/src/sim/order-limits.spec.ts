import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { SellHoldingDto } from './holdings.controller';
import { ExitPositionDto, ModifyOrderDto, PlaceOrderDto } from './sim.controller';

/** A number the database cannot hold is a wrong request (400), not a server fault (500). */
const failing = (cls: new () => object, body: object) => validateSync(plainToInstance(cls, body)).map((e) => e.property);

describe('order numbers', () => {
  const order = { symbol: 'TEST', side: 'BUY', type: 'LIMIT', quantity: 1, price: 10, triggerPrice: 10 };

  it('accepts ordinary values', () => {
    expect(failing(PlaceOrderDto, order)).toEqual([]);
    expect(failing(ModifyOrderDto, { quantity: 5, price: 12.5 })).toEqual([]);
  });

  it('refuses values beyond what an order can hold', () => {
    const huge = { quantity: 3_000_000_000, price: 99_999_999_999, triggerPrice: 99_999_999_999 };
    expect(failing(PlaceOrderDto, { ...order, ...huge }).sort()).toEqual(['price', 'quantity', 'triggerPrice']);
    expect(failing(ModifyOrderDto, huge).sort()).toEqual(['price', 'quantity', 'triggerPrice']);
    expect(failing(SellHoldingDto, { quantity: 3_000_000_000 })).toEqual(['quantity']);
  });

  it('takes the key of an order as a UUID, and also none', () => {
    const idempotencyKey = randomUUID();
    for (const [cls, body] of [[PlaceOrderDto, order], [SellHoldingDto, { quantity: 1 }], [ExitPositionDto, {}]] as const) {
      expect(failing(cls, body)).toEqual([]);
      // As the API does it: what a DTO does not name is taken away.
      const kept = plainToInstance(cls as new () => { idempotencyKey?: string }, { ...body, idempotencyKey });
      expect(validateSync(kept, { whitelist: true })).toEqual([]);
      expect(kept.idempotencyKey).toBe(idempotencyKey);
      expect(failing(cls, { ...body, idempotencyKey: 'again' })).toEqual(['idempotencyKey']);
    }
  });
});
