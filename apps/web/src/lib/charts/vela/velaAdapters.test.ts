import { describe, expect, it } from 'vitest';
import { formatOptionTicker, parseOptionTicker } from './startovaDhanProvider';
import {
  isEditableTarget,
  velaDrawingsStorageKey,
  velaIndicatorsStorageKey,
} from './symbolSafety';
import { chartMarkersToTimelineMarks } from './marksAdapter';

describe('Vela adapters', () => {
  it('round-trips canonical option ticker strings with optional securityId', () => {
    const formatted = formatOptionTicker({
      underlying: 'nifty',
      expiry: '2026-12-24',
      strike: 24500,
      optionType: 'CE',
      securityId: '45123',
    });
    expect(formatted).toBe('OPT:NIFTY:2026-12-24:24500:CE:45123');
    expect(parseOptionTicker(formatted)).toEqual({
      underlying: 'NIFTY',
      expiry: '2026-12-24',
      strike: 24500,
      optionType: 'CE',
      securityId: '45123',
    });
    expect(parseOptionTicker('NIFTY')).toBeNull();
    expect(parseOptionTicker('OPT:NIFTY:2026-12-24:bad:CE')).toBeNull();
  });

  it('scopes persisted drawing storage keys by user scope and seriesKey', () => {
    expect(velaDrawingsStorageKey('user1', 'NIFTY|15m')).toBe('startova:vela:drawings:v1:user1:NIFTY|15m');
    expect(velaDrawingsStorageKey('user1', 'NIFTY|15m')).not.toBe(velaDrawingsStorageKey('user2', 'NIFTY|15m'));
    expect(velaIndicatorsStorageKey('user1', 'BTCUSDT')).toBe('startova:vela:indicators:v1:user1:BTCUSDT');
    expect(velaIndicatorsStorageKey('user1', 'BTCUSDT')).not.toBe(velaIndicatorsStorageKey('user2', 'BTCUSDT'));
  });

  it('detects editable targets so chart shortcuts never steal input', () => {
    expect(isEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: 'CANVAS', isContentEditable: false } as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it('maps customer M5 markers into TimelineMarks with zero price leakage', () => {
    const marks = chartMarkersToTimelineMarks([
      { time: 1_700_000_000, position: 'belowBar', shape: 'arrowUp', colorToken: '--green', text: 'BOS' },
      { time: 1_700_000_300, position: 'aboveBar', shape: 'square', colorToken: '--red', text: 'Zone' },
    ]);
    expect(marks).toHaveLength(2);
    expect(marks[0].time).toBe(1_700_000_000_000);
    expect(marks[0].glyph.letter).toBe('B');
    expect(marks[0].glyph.shape).toBe('diamond');
    expect(marks[1].glyph.letter).toBe('Z');
    expect(marks[1].glyph.shape).toBe('square');
    expect(JSON.stringify(marks)).not.toMatch(/\d{4,}\.\d{2}/);
  });
});
