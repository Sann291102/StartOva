import { describe, expect, it } from 'vitest';
import { byDay, linkOf, readValue, ruleText, shortTime, tagOf } from './alerts';

describe('messages', () => {
  const now = new Date('2026-12-24T10:00:00.000Z');
  it('stand under the day they came, in India', () => {
    // 19:00 UTC on the 22nd is already the 23rd in India.
    const rows = ['2026-12-24T08:42:00Z', '2026-12-23T08:00:00Z', '2026-12-22T19:00:00Z', '2026-12-22T08:00:00Z'].map((createdAt) => ({ createdAt }));
    expect(byDay(rows, now).map((g) => [g.title, g.rows.length])).toEqual([['Today', 1], ['Yesterday', 2], ['Earlier', 1]]);
    expect([shortTime(rows[0]!.createdAt, now), shortTime(rows[3]!.createdAt, now)]).toEqual(['14:12', '22 Dec']);
  });
  it('lead only to pages of StartOva', () => {
    const link = (l: unknown) => linkOf({ metadata: { link: l } });
    expect(link('/portfolio?view=orders')).toBe('/portfolio?view=orders');
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', 5, undefined]) expect(link(bad)).toBeNull();
    expect(linkOf({ metadata: null })).toBeNull();
  });
  it('name the own alert, though it is kept under trading', () => {
    expect([tagOf({ category: 'trade', metadata: { kind: 'price_alert' } }), tagOf({ category: 'trade' }), tagOf({ category: 'announcement' })]).toEqual(['My alert', 'Trading', 'Product']);
  });
});

describe('a typed value', () => {
  it('is read as a person writes it, and nothing else is', () => {
    expect([readValue('2,450'), readValue('₹ 99.5'), readValue('3%')]).toEqual([2450, 99.5, 3]);
    for (const bad of ['', '0', '-3', '1e5', '2.345', 'abc', '99999999']) expect(readValue(bad)).toBeNull();
    expect([ruleText({ kind: 'ABOVE', value: 2450 }), ruleText({ kind: 'MOVE', value: 3 })]).toEqual(['Price goes above 2,450.00', 'Moves 3% or more in a day']);
  });
});
