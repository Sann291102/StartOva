/**
 * Shared, framework-free chart annotation types (zero charting-library imports).
 *
 * Extracted from legacy `TradeChart.tsx` so Vela wrappers, Tara adapters,
 * Intelligence markers, and strategy helpers share one stable contract.
 */

/** A pin on a bar — a strategy signal, an entry, an exit, or a structure event. */
export interface ChartMarker {
  /** Bar time, seconds since epoch (the same space `candleTime` returns). */
  time: number;
  position: 'aboveBar' | 'belowBar' | 'inBar';
  shape: 'circle' | 'square' | 'arrowUp' | 'arrowDown';
  /** Design token name, resolved at draw time so markers re-theme. */
  colorToken: string;
  /** Short on-chart label. */
  text: string;
}

/** A horizontal marker drawn across the chart — used for strategy strikes and levels. */
export interface ChartPriceLine {
  price: number;
  /** Shown at the line's right edge. */
  title: string;
  /** A design token name (e.g. '--up'), resolved at draw time. */
  colorToken?: string;
  dashed?: boolean;
}
