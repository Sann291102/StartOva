import { describe, expect, it } from 'vitest';
import { PASS_LEVEL, placePass, removePass, waitsUntil } from './pass-timeline';

/** Owner rule 2027-01-01: moving between Basic, Gold and Premium never costs a paid day. */

const now = new Date('2027-02-01T00:00:00Z');
const d = (n: number) => new Date(now.getTime() + n * 86_400_000);
const pass = (id: string, plan: string, days: number) => ({ id, planCode: `intelligence${plan && `_${plan}`}`, expiresAt: d(days) });

describe('placing a new pass', () => {
  it('a first pass runs from now', () => expect(placePass([], 'intelligence_basic', 28, now)).toEqual({ expiresAt: d(28), push: [] }));

  it('moves up: Gold now, the 20 Basic days wait', () =>
    expect(placePass([pass('b', 'basic', 20)], 'intelligence_gold', 28, now)).toEqual({ expiresAt: d(28), push: [{ id: 'b', expiresAt: d(48) }] }));

  it('moves down: Basic starts after Gold', () =>
    expect(placePass([pass('g', 'gold', 10)], 'intelligence_basic', 28, now)).toEqual({ expiresAt: d(38), push: [] }));

  it('moves down with Basic days already waiting: after those too', () =>
    expect(placePass([pass('g', 'gold', 10), pass('b', 'basic', 30)], 'intelligence_basic', 28, now)).toEqual({ expiresAt: d(58), push: [] }));

  it('the same plan stacks as before', () =>
    expect(placePass([pass('g', 'gold', 10)], 'intelligence_gold', 28, now)).toEqual({ expiresAt: d(38), push: [] }));

  it('an old full pass counts as Gold', () => {
    expect(placePass([pass('o', '', 100)], 'intelligence_gold', 28, now).expiresAt).toEqual(d(128));
    expect(placePass([pass('o', '', 100)], 'intelligence_premium', 28, now)).toEqual({ expiresAt: d(28), push: [{ id: 'o', expiresAt: d(128) }] });
  });

  it('a pass that has ended does not count', () =>
    expect(placePass([pass('b', 'basic', -1)], 'intelligence_gold', 28, now)).toEqual({ expiresAt: d(28), push: [] }));

  it('knows the sold plans and no other', () => expect(Object.keys(PASS_LEVEL).sort()).toEqual(['intelligence', 'intelligence_basic', 'intelligence_gold', 'intelligence_premium']));
});

describe('taking a pass back', () => {
  it('a refund of Gold after 10 days gives Basic back at once', () =>
    expect(removePass([pass('b', 'basic', 38)], pass('g', 'gold', 18), now)).toEqual([{ id: 'b', expiresAt: d(20) }]));

  it('a refund of a Gold pass that waits behind Premium removes only its own days', () =>
    expect(removePass([pass('p', 'premium', 28), pass('b', 'basic', 66)], pass('g', 'gold', 46), now)).toEqual([{ id: 'b', expiresAt: d(48) }]));

  it('a refund of the first of two Gold passes moves the second up', () =>
    expect(removePass([pass('g2', 'gold', 46)], pass('g1', 'gold', 18), now)).toEqual([{ id: 'g2', expiresAt: d(28) }]));

  it('a refund of the lowest pass moves nothing', () =>
    expect(removePass([pass('g', 'gold', 10)], pass('b', 'basic', 38), now)).toEqual([]));

  it('a refund after the pass ended moves nothing', () =>
    expect(removePass([pass('b', 'basic', 20)], pass('g', 'gold', -1), now)).toEqual([]));

  it('undoes exactly what placing did', () => {
    const before = [pass('o', '', 12), pass('b', 'basic', 30)];
    const placed = placePass(before, 'intelligence_premium', 28, now);
    const after = before.map((p) => ({ ...p, expiresAt: placed.push.find((x) => x.id === p.id)!.expiresAt }));
    expect(removePass(after, { id: 'p', planCode: 'intelligence_premium', expiresAt: placed.expiresAt }, now)).toEqual(before.map(({ id, expiresAt }) => ({ id, expiresAt })));
  });
});

describe('a pass that waits', () => {
  it('starts when the last higher one ends; the highest waits for nothing', () => {
    const all = [pass('b', 'basic', 76), pass('g', 'gold', 46), pass('p', 'premium', 28)];
    expect(all.map((p) => waitsUntil(all, p, now))).toEqual([d(46), d(28), null]);
    expect(waitsUntil([pass('g', 'gold', -1), pass('b', 'basic', 20)], pass('b', 'basic', 20), now)).toBeNull();
  });
});
