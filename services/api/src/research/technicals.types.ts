/**
 * The Research technicals report (`GET /research/:symbol/technicals`).
 *
 * Every number carries what KIND of evidence it is, so the screen can never
 * present a calculation as a market fact, or a pattern as a prediction:
 *
 *   verified     what the market data source reported (a close, a volume)
 *   calculated   a formula applied to that data (an average, RSI, ATR)
 *   observation  a description of what the history shows (a 52-week high,
 *                prices the market turned at before, a run of sessions)
 *   ai           a model's interpretation (never produced by this report)
 *   unavailable  could not be computed, with the reason
 *
 * Readings are descriptive sentences, never a call: no "bullish", "bearish",
 * "buy" or "sell", and no count of signals.
 */

export type EvidenceKind = 'verified' | 'calculated' | 'observation' | 'ai' | 'unavailable';

export type EvidenceUnit = 'price' | 'percent' | 'index' | 'ratio' | 'volume' | 'count';

export interface EvidenceItem {
  id: string;
  label: string;
  kind: EvidenceKind;
  value: number | null;
  unit: EvidenceUnit;
  /** How the value is produced, in one checkable sentence. */
  method: string;
  /** A neutral description of the value; null when unavailable. */
  reading: string | null;
  /** Why the value is missing (kind 'unavailable' only). */
  reason?: string;
  /** The bar date (ISO) the value refers to, when it is not the latest bar. */
  at?: string;
}

export interface SupportResistanceLevel {
  price: number;
  /** How many confirmed swings the level is built from. */
  touches: number;
  /** Date (ISO) of the newest touch. */
  lastTouched: string | null;
  /** Relative to the last close only: 'resistance' means above it. Not a forecast. */
  role: 'support' | 'resistance';
}

export interface TechnicalsReport {
  symbol: string;
  market: 'INDIA' | 'US' | 'CRYPTO';
  /** Who supplied the candles. */
  source: string;
  interval: '1d';
  status: 'ok' | 'unavailable';
  /** Set when status is 'unavailable'. */
  reason?: string;
  generatedAt: string;
  /** Date (ISO) of the newest COMPLETE daily bar used. */
  asOf: string | null;
  /** Number of complete daily bars used. */
  bars: number;
  /** True when a still-forming bar for today was left out. */
  formingBarExcluded: boolean;
  verified: EvidenceItem[];
  indicators: EvidenceItem[];
  observations: EvidenceItem[];
  supportResistance: {
    kind: 'observation' | 'unavailable';
    method: string;
    levels: SupportResistanceLevel[];
    reason?: string;
    validity?: string;
  };
  floorPivots: {
    kind: 'calculated' | 'unavailable';
    method: string;
    basedOn: string | null;
    values: { pivot: number; r1: number; r2: number; s1: number; s2: number } | null;
  };
  /** The last 60 complete bars, for the price and volume chart. Verified data. */
  series: Array<{ t: string; c: number; v: number }>;
  note: string;
}
