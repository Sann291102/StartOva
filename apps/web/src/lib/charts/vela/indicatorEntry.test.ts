import { describe, expect, it } from 'vitest';
import { entryOf, fromEntry } from './indicatorEntry';

const handle = (nativeType: string, values: Record<string, unknown>) => ({
  nativeType,
  inputs: [{ key: 'length', type: 'int', defval: 20 }, { key: 'maType', type: 'string', defval: 'SMA' }, { key: 'color', type: 'color', defval: '#fff' }],
  inputValues: () => ({ length: 20, maType: 'SMA', color: '#fff', ...values }),
});

describe('an indicator as it is kept', () => {
  it('is only its type while nothing was changed', () => expect(entryOf(handle('sma', {}))).toBe('sma'));
  it('keeps the length, so a 200-bar average comes back as one', () => {
    const entry = entryOf(handle('sma', { length: 200 }));
    expect(entry).toBe('sma@length=200');
    expect(fromEntry(entry)).toEqual({ type: 'sma', inputs: { length: 200 } });
  });
  it('keeps choices, but no colours', () => expect(fromEntry(entryOf(handle('moving-average', { maType: 'RMA (SMMA)', length: 16, color: '#000' })))).toEqual({ type: 'moving-average', inputs: { length: 16, maType: 'RMA (SMMA)' } }));
  it('reads what was kept before settings were', () => expect(fromEntry('rsi')).toEqual({ type: 'rsi' }));
  it('drops what is no setting', () => expect(fromEntry('sma@length,=3,x=<b>')).toEqual({ type: 'sma', inputs: {} }));
});
