import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { expect, it } from 'vitest';
import { orderErrorText } from './order-error';

it('explains a discipline stop and never carries the override token', () => {
  const text = orderErrorText(new ConflictException({ error: 'discipline_limit', limitType: 'MAX_LOSS', detail: { limit: 1000, current: -23141.94 }, overrideToken: 'signed-secret' }));
  expect(text).toBe("Stopped by the account holder's own daily limit: loss (limit 1000, now -23141.94).");
  expect(text).not.toContain('signed-secret');
});

it('keeps ordinary messages as they are', () => {
  expect(orderErrorText(new NotFoundException('No live quote for "NIFTY" right now'))).toBe('No live quote for "NIFTY" right now');
  expect(orderErrorText(new BadRequestException(['a', 'b']))).toBe('a; b');
  expect(orderErrorText(new Error('connection reset'))).toBe('connection reset');
  expect(orderErrorText('plain')).toBe('plain');
});
