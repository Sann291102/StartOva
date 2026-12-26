/**
 * The order block of every stock, for the small window of the market stage. Pure: the scan
 * writes what `blocksOf` picks beside its evidence, and `stageBlocks` reads it back.
 *
 * It is the zone the evidence of that side names. A stock without a usable read, or read
 * before blocks were kept, is absent, so "no order block" is said only where the scan
 * looked and saw none.
 *
 * The owner asked for this on 26 December 2026. It changes the rule of 20 December that a
 * zone's edges never leave the server: they do here, and only here. Still no VWAP, entry,
 * stop or target.
 */
import type { Side, StructureResult, ZoneStatus } from './structure-engine';
import { rowStructure, type SnapshotRow } from './structure-view';

export interface StageBlock {
  top: number;
  bottom: number;
  /** Open time of the last candle of its base. */
  formedAt: string;
  status: ZoneStatus;
  /** Separate returns of the price into it. */
  touches: number;
  /** Open time of the candle that closed beyond it. */
  brokenAt: string | null;
}

export type SideBlocks = Record<Side, StageBlock | null>;
export type StageStockBlocks = SideBlocks & {
  symbol: string;
  /** Open time of the newest closed candle that was read. */
  lastClosedAt: string;
};

const round = (n: number) => Number(n.toFixed(4));

/** The zone each side of the evidence is about, with its edges. */
export function blocksOf(r: Pick<StructureResult, 'zones' | 'bull' | 'bear'>): SideBlocks {
  const pick = (side: Side): StageBlock | null => {
    const at = r[side].zoneFormedAt;
    const z = at === null ? undefined : r.zones.find((x) => x.formedAt === at && x.kind === (side === 'bull' ? 'demand' : 'supply'));
    return z ? { top: round(z.top), bottom: round(z.bottom), formedAt: new Date(z.formedAt).toISOString(), status: z.status, touches: z.touches, brokenAt: z.brokenAt === null ? null : new Date(z.brokenAt).toISOString() } : null;
  };
  return { bull: pick('bull'), bear: pick('bear') };
}

const isTime = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

/** Null: none stands on this side. Undefined: what is stored is not a block. */
function readBlock(v: unknown): StageBlock | null | undefined {
  if (v === null) return null;
  const b = v as Partial<StageBlock> | undefined;
  if (!b || typeof b.top !== 'number' || typeof b.bottom !== 'number' || !(b.top > b.bottom) || !(b.bottom > 0) || !isTime(b.formedAt)) return undefined;
  if (b.status !== 'fresh' && b.status !== 'touched' && b.status !== 'broken') return undefined;
  if (!Number.isInteger(b.touches) || b.touches! < 0 || !(b.brokenAt === null || isTime(b.brokenAt))) return undefined;
  return { top: b.top, bottom: b.bottom, formedAt: b.formedAt, status: b.status, touches: b.touches!, brokenAt: b.brokenAt };
}

export function stageBlocks(snaps: readonly SnapshotRow[]): StageStockBlocks[] {
  return snaps.flatMap((snap): StageStockBlocks[] => {
    const read = (['bull', 'bear'] as const).every((side) => rowStructure(side, snap, { enabled: true, marketOpen: false, now: 0 }).status === 'ok');
    if (!read) return [];
    const kept = (snap.evidence as { blocks?: Partial<SideBlocks> | null } | null)?.blocks;
    const [bull, bear] = [readBlock(kept?.bull), readBlock(kept?.bear)];
    return bull === undefined || bear === undefined ? [] : [{ symbol: snap.symbol, lastClosedAt: snap.lastClosedAt!.toISOString(), bull, bear }];
  });
}
