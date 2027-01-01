import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { orderErrorText } from '../common/order-error';
import { validateLimits } from './discipline-limits';
import { pauseEnd, pauseRefusal, turnRefusal } from './discipline-pause';
import { changeRules, rulesOn } from './discipline-rules';

const at = (time: string) => new Date(`2026-12-24T${time}+05:30`);
const RULES = { maxMinutes: 240, maxTrades: 10, maxLoss: 10_000, targetProfit: null, pauseMinutes: 15 };

describe('the pause after a losing trade', () => {
  it('runs from the loss for the minutes the person chose, and not one second longer', () => {
    expect(pauseEnd(at('11:00:00'), 15, at('11:00:01'))).toEqual(at('11:15:00'));
    expect(pauseEnd(at('11:00:00'), 15, at('11:14:59'))).toEqual(at('11:15:00'));
    expect(pauseEnd(at('11:00:00'), 15, at('11:15:00'))).toBeNull();
  });

  it('is not there without a loss, and not without a length', () => {
    expect(pauseEnd(null, 15, at('11:00:00'))).toBeNull();
    expect(pauseEnd(at('11:00:00'), 0, at('11:00:01'))).toBeNull();
  });

  it('a longer pause starts at once; a shorter one, or none, waits for the next trading day', () => {
    expect(changeRules(RULES, { ...RULES, pauseMinutes: 30 }, '2026-12-28')).toEqual({ now: { ...RULES, pauseMinutes: 30 }, next: null });
    for (const pauseMinutes of [5, 0]) {
      const stored = changeRules(RULES, { ...RULES, pauseMinutes }, '2026-12-28');
      expect(stored).toMatchObject({ now: { pauseMinutes: 15 }, next: { from: '2026-12-28', pauseMinutes } });
      expect(rulesOn(stored, '2026-12-28')).toEqual({ now: { ...RULES, pauseMinutes }, next: null });
    }
  });

  it('takes whole minutes up to four hours, and may be left out', () => {
    const limits = { maxMinutes: 240, maxTrades: 10, maxLoss: 10_000 };
    for (const pauseMinutes of [undefined, 0, 1, 15, 240]) expect(validateLimits({ ...limits, pauseMinutes })).toBeNull();
    for (const pauseMinutes of [-1, 2.5, 241, Number.NaN]) expect(validateLimits({ ...limits, pauseMinutes })).toBe('pause_minutes_out_of_range');
  });

  it('says in Indian time how long it runs, and carries nothing that gets around it', () => {
    const refused = pauseRefusal(at('11:42:10'));
    expect(refused).toBeInstanceOf(ConflictException);
    expect(refused.getResponse()).toEqual({
      error: 'discipline_pause',
      message: 'Your pause after a losing trade runs until 11:43. Until then you can close positions, but not open new ones.',
      pausedUntil: '2026-12-24T06:12:10.000Z',
    });
  });

  it('is written beside an agent trade in words', () => {
    expect(orderErrorText(pauseRefusal(at('11:42:00')))).toBe("Stopped by the account holder's own pause after a losing trade (until 11:42).");
    expect(orderErrorText(turnRefusal())).toMatch(/^This order would close your position at a loss/);
  });
});
