/**
 * Milestone 3: join the stored structure evidence onto the board rows of a
 * market snapshot. Pure: the service reads the rows, this decides what a row
 * may say. A symbol with no stored scan, an older rule version or a scan
 * that could not read candles says so with a reason code; nothing is filled in.
 */
import type { MarketIntelOk, StrengthRow } from './market-intel';
import { CANDLE_MS, STRUCTURE_RULES_VERSION, type SideEvidence } from './structure-engine';

/** Evidence older than this, while the market is open, is labelled stale. */
export const STRUCTURE_STALE_MS = 3 * CANDLE_MS;

/** Per-stock context the scan read with the structure: sector, relative volume, higher-timeframe trend. */
export interface RowContext {
  sector: string | null;
  /** Volume so far today over the prior sessions' mean to the same time; null when not read. */
  rvol: number | null;
  rvolSessions: number | null;
  tf15: 'up' | 'down' | null;
  tf1h: 'up' | 'down' | null;
}

export type RowStructure =
  | ({ status: 'ok'; lastClosedAt: string; scannedAt: string; stale: boolean; context: RowContext } & Omit<SideEvidence, 'zoneFormedAt'>)
  | { status: 'unavailable'; reason: 'not_scanned' | 'scan_off' | 'old_rules' | 'candles_unreachable' | 'too_few_candles' | 'no_closed_candles' };

export interface StructureSummary {
  /** The scan is switched on for this API (WORKSTATION_STRUCTURE_SCAN=on). */
  enabled: boolean;
  rulesVersion: string;
  /** Newest scan time among the board rows; null when none was scanned. */
  lastScanAt: string | null;
  /** Board rows that carry structure evidence. */
  withEvidence: number;
}

export interface SnapshotRow {
  symbol: string;
  ruleVersion: string;
  lastClosedAt: Date | null;
  scannedAt: Date;
  evidence: unknown;
}

/** A price-shaped number (the M4 wording rule): customer text never carries one. */
export const PRICE_SHAPED = /\d[\d,]*\.\d{2}/;

const UNAVAILABLE_REASONS = new Set(['candles_unreachable', 'too_few_candles', 'no_closed_candles']);

/** A stored side's evidence has the shape the engine writes (`zoneFormedAt` may be missing on M3 rows). */
export function isSide(v: unknown): v is SideEvidence {
  const s = v as SideEvidence;
  return (
    !!s &&
    typeof s === 'object' &&
    typeof s.bos === 'boolean' &&
    typeof s.sweep === 'boolean' &&
    ['none', 'fresh', 'touched'].includes(s.ob) &&
    ['none', 'open', 'filled'].includes(s.fvg) &&
    [0, 1, 2].includes(s.retest) &&
    (s.vwap === null || typeof s.vwap === 'boolean') &&
    !!s.state &&
    typeof s.state.key === 'string' &&
    typeof s.state.label === 'string' &&
    Array.isArray(s.working)
  );
}

export function rowStructure(side: 'bull' | 'bear', snap: SnapshotRow | undefined, opts: { enabled: boolean; marketOpen: boolean; now: number }): RowStructure {
  if (!snap) return { status: 'unavailable', reason: opts.enabled ? 'not_scanned' : 'scan_off' };
  if (snap.ruleVersion !== STRUCTURE_RULES_VERSION) return { status: 'unavailable', reason: 'old_rules' };
  const ev = snap.evidence as Record<string, unknown> | null;
  const why = ev && typeof ev.unavailable === 'string' ? ev.unavailable : null;
  if (why) return { status: 'unavailable', reason: UNAVAILABLE_REASONS.has(why) ? (why as 'too_few_candles') : 'candles_unreachable' };
  const s = ev?.[side];
  if (!snap.lastClosedAt || !isSide(s)) return { status: 'unavailable', reason: 'not_scanned' };
  const closeAt = snap.lastClosedAt.getTime() + CANDLE_MS;
  return {
    status: 'ok',
    vwap: s.vwap,
    ob: s.ob,
    bos: s.bos,
    fvg: s.fvg,
    sweep: s.sweep,
    retest: s.retest,
    state: { key: s.state.key, label: s.state.label },
    // A snapshot written before milestone 5 can still hold the VWAP value or a
    // gap's edges in its working lines; those never reach a customer.
    working: s.working.filter((w): w is string => typeof w === 'string' && !PRICE_SHAPED.test(w)).slice(0, 8),
    lastClosedAt: snap.lastClosedAt.toISOString(),
    scannedAt: snap.scannedAt.toISOString(),
    stale: opts.marketOpen && opts.now - closeAt > STRUCTURE_STALE_MS,
    context: rowContext(ev?.meta),
  };
}

/** The scan's per-stock context, validated field by field; anything missing reads as not known. */
export function rowContext(v: unknown): RowContext {
  const m = (v ?? {}) as Record<string, unknown>;
  const rv = (m.rvol ?? null) as { ratio?: unknown; sessions?: unknown } | null;
  const tf = (m.tf ?? {}) as Record<string, unknown>;
  const trend = (x: unknown): 'up' | 'down' | null => (x === 'up' || x === 'down' ? x : null);
  const ratio = rv && typeof rv.ratio === 'number' && Number.isFinite(rv.ratio) ? rv.ratio : null;
  return {
    sector: typeof m.sector === 'string' && m.sector.length <= 80 ? m.sector : null,
    rvol: ratio,
    rvolSessions: ratio !== null && typeof rv?.sessions === 'number' ? rv.sessions : null,
    tf15: trend(tf.m15),
    tf1h: trend(tf.h1),
  };
}

export function attachStructure(
  intel: MarketIntelOk,
  snaps: SnapshotRow[],
  opts: { enabled: boolean; marketOpen: boolean; now: number },
): MarketIntelOk & { structure: StructureSummary } {
  const bySymbol = new Map(snaps.map((s) => [s.symbol, s]));
  let withEvidence = 0;
  let lastScan: number | null = null;
  const withRows = (side: 'bull' | 'bear') =>
    intel.boards[side].rows.map((r: StrengthRow) => {
      const structure = rowStructure(side, bySymbol.get(r.symbol), opts);
      if (structure.status === 'ok') {
        withEvidence += 1;
        const t = Date.parse(structure.scannedAt);
        lastScan = lastScan === null ? t : Math.max(lastScan, t);
      }
      return { ...r, structure };
    });
  const bull = withRows('bull');
  const bear = withRows('bear');
  const scanned = withEvidence > 0;
  return {
    ...intel,
    boards: { bull: { ...intel.boards.bull, rows: bull }, bear: { ...intel.boards.bear, rows: bear } },
    // Once evidence exists, VWAP and structure states are no longer "not available".
    unavailable: scanned ? intel.unavailable.filter((u) => !/^VWAP|^Structure states/.test(u.what)) : intel.unavailable,
    structure: {
      enabled: opts.enabled,
      rulesVersion: STRUCTURE_RULES_VERSION,
      lastScanAt: lastScan === null ? null : new Date(lastScan).toISOString(),
      withEvidence,
    },
  };
}

/** One headline index's structure, both sides, for the market brief. Same customer rules as a board row: no prices. */
export interface IndexStructure {
  symbol: string;
  bull: RowStructure;
  bear: RowStructure;
}

/**
 * Structure for the headline indices the snapshot ranks under Index strength,
 * in that order. Built with `rowStructure`, so an index reads exactly like a
 * board row: evidence chips, a state, price-free working lines, or a reason
 * code when there is nothing to show.
 */
export function indexStructures(
  symbols: readonly string[],
  snaps: SnapshotRow[],
  opts: { enabled: boolean; marketOpen: boolean; now: number },
): IndexStructure[] {
  const bySymbol = new Map(snaps.map((s) => [s.symbol, s]));
  return symbols.map((symbol) => {
    const snap = bySymbol.get(symbol);
    return { symbol, bull: rowStructure('bull', snap, opts), bear: rowStructure('bear', snap, opts) };
  });
}

/**
 * Structure scan switch. Explicit opt-in everywhere (`on`): the scan reads
 * candles for the whole F&O universe every 5 minutes through the live-feed
 * bridge, which spends the Dhan account's historical-data quota, and writes
 * the zone store. A checkout that merely runs the API never starts it.
 */
export function structureScanEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.WORKSTATION_STRUCTURE_SCAN ?? '').trim().toLowerCase() === 'on';
}
