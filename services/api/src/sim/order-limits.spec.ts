import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { SellHoldingDto } from './holdings.controller';
import { ModifyOrderDto, PlaceOrderDto } from './sim.controller';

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
});
