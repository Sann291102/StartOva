import type { TimelineMark } from '@luxalgo/vela';
import type { ChartMarker } from '@/lib/charts/types';
import { readCssToken } from './theme';

/**
 * Converts StartOva bar markers (`ChartMarker`, epoch seconds, colorToken)
 * into Vela `TimelineMark[]` (epoch ms, resolved color, glyph letter).
 *
 * Security invariant for customer Intelligence `/intelligence`:
 * `ChartWorkspace` only passes hardcoded labels (`Zone`, `Retest`, `Broken`,
 * `BOS`, `Sweep`, `FVG`) — NO prices, NO zone edges, NO VWAP, NO paper trades.
 */

function markerLetter(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '•';
  const upper = trimmed.toUpperCase();
  if (upper === 'BOS') return 'B';
  if (upper === 'FVG') return 'F';
  if (upper.startsWith('RETEST')) return 'R';
  if (upper.startsWith('ZONE')) return 'Z';
  if (upper.startsWith('BROKEN')) return 'X';
  if (upper.startsWith('SWEEP')) return 'S';
  return upper.slice(0, 1);
}

function markerShape(shape: ChartMarker['shape']): 'circle' | 'square' | 'diamond' | 'pin' {
  switch (shape) {
    case 'square':
      return 'square';
    case 'arrowUp':
    case 'arrowDown':
      return 'diamond';
    case 'circle':
    default:
      return 'circle';
  }
}

export function chartMarkersToTimelineMarks(markers: readonly ChartMarker[]): TimelineMark[] {
  return markers.map((m, idx) => {
    const color = readCssToken(m.colorToken, '#8ea0c4');
    return {
      id: `m-${m.time}-${m.text}-${idx}`,
      time: m.time * 1000,
      title: m.text,
      tooltip: m.text,
      glyph: {
        shape: markerShape(m.shape),
        color,
        letter: markerLetter(m.text),
      },
      content: { text: m.text },
    };
  });
}
