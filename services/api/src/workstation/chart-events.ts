/**
 * Milestone 5: the customer chart's markers for one symbol.
 *
 * Owner decision (2026-12-20): a customer's chart shows the 5-minute candles
 * plus a marker on each candle where the structure engine saw something
 * happen. A marker carries a time, a kind, a side and fixed words. It never
 * carries a price, a zone edge or a VWAP value: those stay on the server for
 * customers, from every endpoint. The admin chart (owner and admins only)
 * reads the edges separately.
 *
 * Pure: the service reads the stored snapshot, this decides what may be said.
 */
import { CANDLE_MS, MAX_EVENTS, STRUCTURE_RULES_VERSION, type Side, type StructureEventKind } from './structure-engine';
import { STRUCTURE_STALE_MS } from './structure-view';

const KINDS: ReadonlySet<StructureEventKind> = new Set(['zone_formed', 'zone_retest', 'zone_broken', 'bos', 'sweep', 'fvg']);

/** Fixed words per kind and side. Nothing is interpolated, so no price can reach them. */
export const EVENT_LABEL: Record<StructureEventKind, Record<Side, string>> = {
  zone_formed: { bull: 'Demand zone formed', bear: 'Supply zone formed' },
  zone_retest: { bull: 'Price returned to a demand zone', bear: 'Price returned to a supply zone' },
  zone_broken: { bull: 'Demand zone broken: a close beyond its far edge', bear: 'Supply zone broken: a close beyond its far edge' },
  bos: { bull: 'Bullish break of structure: closed above the last swing high', bear: 'Bearish break of structure: closed below the last swing low' },
  sweep: { bull: 'Swept a support pool and closed back', bear: 'Swept a resistance pool and closed back' },
  fvg: { bull: 'Bullish gap left (three-candle imbalance)', bear: 'Bearish gap left (three-candle imbalance)' },
};

export interface ChartEvent {
  /** Open time of the candle, ISO. */
  at: string;
  kind: StructureEventKind;
  side: Side;
  label: string;
}

export type ChartUnavailableReason =
  | 'display_not_permitted'
  | 'scan_off'
  | 'not_scanned'
  | 'old_rules'
  | 'too_few_candles'
  | 'candles_unreachable';

export type ChartEventsResponse =
  | {
      status: 'ok';
      symbol: string;
      rulesVersion: string;
      /** Open time of the newest closed candle the scan read. */
      lastClosedAt: string;
      scannedAt: string;
      /** The market is open and the scan is behind it. */
      stale: boolean;
      events: ChartEvent[];
    }
  | { status: 'unavailable'; symbol: string; reason: ChartUnavailableReason };

export interface StoredSnapshot {
  ruleVersion: string;
  lastClosedAt: Date | null;
  scannedAt: Date;
  evidence: unknown;
}

/** Keep only well-formed stored events; anything else is dropped, never repaired. */
export function readEvents(raw: unknown): ChartEvent[] | null {
  if (!Array.isArray(raw)) return null;
  const out: ChartEvent[] = [];
  for (const e of raw) {
    const x = e as { at?: unknown; kind?: unknown; side?: unknown };
    if (!x || typeof x !== 'object') continue;
    if (typeof x.at !== 'number' || !Number.isFinite(x.at)) continue;
    if (typeof x.kind !== 'string' || !KINDS.has(x.kind as StructureEventKind)) continue;
    if (x.side !== 'bull' && x.side !== 'bear') continue;
    const kind = x.kind as StructureEventKind;
    out.push({ at: new Date(x.at).toISOString(), kind, side: x.side, label: EVENT_LABEL[kind][x.side] });
  }
  return out.slice(-MAX_EVENTS);
}

export function chartEvents(
  symbol: string,
  snap: StoredSnapshot | null,
  opts: { enabled: boolean; marketOpen: boolean; now: number },
): ChartEventsResponse {
  const unavailable = (reason: ChartUnavailableReason): ChartEventsResponse => ({ status: 'unavailable', symbol, reason });
  if (!snap) return unavailable(opts.enabled ? 'not_scanned' : 'scan_off');
  if (snap.ruleVersion !== STRUCTURE_RULES_VERSION) return unavailable('old_rules');
  const ev = snap.evidence as Record<string, unknown> | null;
  const why = ev && typeof ev.unavailable === 'string' ? ev.unavailable : null;
  if (why === 'too_few_candles' || why === 'no_closed_candles') return unavailable('too_few_candles');
  if (why) return unavailable('candles_unreachable');
  // A snapshot written before milestone 5 has no events yet; the next scan adds them.
  const events = readEvents(ev?.events);
  if (!snap.lastClosedAt || events === null) return unavailable('not_scanned');
  const closeAt = snap.lastClosedAt.getTime() + CANDLE_MS;
  return {
    status: 'ok',
    symbol,
    rulesVersion: STRUCTURE_RULES_VERSION,
    lastClosedAt: snap.lastClosedAt.toISOString(),
    scannedAt: snap.scannedAt.toISOString(),
    stale: opts.marketOpen && opts.now - closeAt > STRUCTURE_STALE_MS,
    events,
  };
}
