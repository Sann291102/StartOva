import { describe, expect, it } from 'vitest';
import { displayLabels } from './displayLabel';

describe('displayLabels', () => {
  it('claims nothing when the bridge sends no stamp or a strange one', () => {
    for (const stamp of [null, undefined, {}, { mode: 'realtime' }]) {
      const l = displayLabels(stamp);
      expect(l.badge).toBeNull();
      expect(l.source).toBeNull();
      expect(l.sentence).toBeNull();
      expect(l.delayed).toBe(false);
    }
  });

  it('live: no badge, names the source', () => {
    const l = displayLabels({ mode: 'live', delayMinutes: 0, via: 'Dhan', warmingUp: false });
    expect(l.badge).toBeNull();
    expect(l.source).toBe('via Dhan');
    expect(l.sentence).toBe('Data via Dhan.');
    expect(l.title).toBe('Live prices. Data via Dhan.');
  });

  it('delayed: says how late, and that option chains are withheld', () => {
    const l = displayLabels({ mode: 'delayed', delayMinutes: 15, via: 'TrueData', warmingUp: false });
    expect(l.badge).toBe('Delayed 15 min');
    expect(l.sentence).toBe('Prices are delayed by 15 minutes. Data via TrueData.');
    expect(l.title).toMatch(/Option chains are not shown/);
    expect(l.delayed).toBe(true);
  });

  it('warming up: explains why no prices are shown yet', () => {
    const l = displayLabels({ mode: 'delayed', delayMinutes: 15, via: 'Dhan', warmingUp: true });
    expect(l.badge).toBe('Delayed prices starting');
    expect(l.sentence).toBe('Prices are shown 15 minutes late and appear once that time has passed. Data via Dhan.');
    expect(l.warmingUp).toBe(true);
  });

  it('never prints a bad number or an empty source', () => {
    const l = displayLabels({ mode: 'delayed', delayMinutes: 'x', via: '  ' });
    expect(l.badge).toBe('Delayed');
    expect(l.source).toBeNull();
    expect(l.sentence).toBe('Prices are delayed by a few minutes.');
  });
});
