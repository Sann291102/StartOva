/**
 * The moving pictures of StartOva Intelligence ("In motion"): what the closed
 * 5-minute candles of one session say about the whole market. Pure: the scan
 * stores the candles, the service reads them, this decides what may be said.
 *
 * Every figure is a fact of closed candles. A range is left only by a candle
 * that CLOSED outside it; a touch is not counted. A stock without a clean
 * range is named with its reason and never estimated. Nothing here ranks a
 * stock as a trade: no entry, stop, target, score or strike is part of the
 * output (ADR-002). A year of our own candles shows why: of the stocks that
 * leave their first 30 minutes, 80% come back inside, and the hour after the
 * exit is no different from that of any other stock.
 */
import type { UniverseRead, MarketIntelOk } from './market-intel';
import { STAGE_SLOTS, stageHistory, stageSlot, type StageBar, type StageRow } from './stage';
import { closedCandles, sessionKey, type Candle } from './structure-engine';
import type { SnapshotRow } from './structure-view';

export const MOTION_RULES_VERSION = 'motion-v1';

// ------------------------------------------------------------------ baseline

/** Fewer earlier sessions than this with a candle at that time give no usual volume. */
export const USUAL_MIN_SESSIONS = 3;
/** A session with fewer candles is a part of a day; its high and low are not the day's. */
const WHOLE_SESSION = 60;

/** What the sessions before the one on the screen say about a stock. */
export interface Baseline {
  /** The session it stands before, YYYY-MM-DD. */
  session: string;
  /** The session before that one, with its high, low and last candle's close. */
  day: string;
  high: number;
  low: number;
  close: number;
  /** Average volume of each 5-minute candle over the earlier sessions; null where too few have it. */
  usual: (number | null)[];
  /** How many earlier sessions there were. */
  sessions: number;
}

/** From candles the scan has already read. Null when the session before is missing or only a part of a day. */
export function baselineOf(raw: readonly Candle[], session: string, now: number): Baseline | null {
  const days = new Map<string, Candle[]>();
  for (const c of closedCandles(raw, now)) {
    if (stageSlot(c.t) === null || c.l <= 0) continue;
    const day = sessionKey(c.t);
    if (day >= session) continue;
    const list = days.get(day);
    if (list) list.push(c);
    else days.set(day, [c]);
  }
  const day = [...days.keys()].sort().pop();
  const last = day === undefined ? undefined : days.get(day)!;
  if (!last || last.length < WHOLE_SESSION) return null;
  const sums = new Array<number>(STAGE_SLOTS).fill(0);
  const seen = new Array<number>(STAGE_SLOTS).fill(0);
  for (const list of days.values()) for (const c of list) { const s = stageSlot(c.t)!; sums[s] += c.v; seen[s] += 1; }
  return {
    session,
    day: day!,
    high: Math.max(...last.map((c) => c.h)),
    low: Math.min(...last.map((c) => c.l)),
    close: last[last.length - 1].c,
    usual: sums.map((v, s) => (seen[s] >= USUAL_MIN_SESSIONS && v > 0 ? Math.round(v / seen[s]) : null)),
    sessions: days.size,
  };
}

/** A stored row back into a baseline; null when it is of another session or not whole. */
export function readBaseline(row: unknown, session: string): Baseline | null {
  const b = row as Baseline | null | undefined;
  if (!b || b.session !== session || ![b.high, b.low, b.close].every((n) => Number.isFinite(n) && n > 0) || b.high < b.low) return null;
  if (!Array.isArray(b.usual) || b.usual.length !== STAGE_SLOTS || !b.usual.every((v) => v === null || (typeof v === 'number' && v > 0))) return null;
  return b;
}

// -------------------------------------------------------------------- ranges

/** [slot, side, volume]: a candle that closed above (1) or below (-1) the range, or back inside (0), and its volume against the average candle of the day before it. */
export type Exit = [number, 1 | -1 | 0, number | null];
export interface Range {
  high: number;
  low: number;
  exits: Exit[];
}

/** Every time the close changed its side of the range, from candle `from` on. */
export function exitsOf(bars: readonly StageBar[], high: number, low: number, from: number): Exit[] {
  const out: Exit[] = [];
  let side: 1 | -1 | 0 = 0;
  let volume = 0;
  let count = 0;
  for (const [slot, , , , c, v] of bars) {
    if (slot >= from) {
      const now = c > high ? 1 : c < low ? -1 : 0;
      if (now !== side) {
        out.push([slot, now, volume > 0 ? Math.round((v / (volume / count)) * 100) / 100 : null]);
        side = now;
      }
    }
    volume += v;
    count += 1;
  }
  return out;
}

/** 15 or 30 minutes from 09:15, as a number of candles. */
export const OPENING = { m30: 6, m15: 3 } as const;
export type OpeningKey = keyof typeof OPENING;

/** `missing`: that candle of the opening is not there, so its high and low are not known. */
export type OpeningRange = Range | { missing: number } | { forming: true; high: number; low: number };

/**
 * The high and low of the first candles from 09:15. All of them have to be
 * there: a range that starts at the first candle found would be a different one.
 */
export function openingOf(bars: readonly StageBar[], candles: number, asOf: number): OpeningRange {
  const first = bars.filter((b) => b[0] < candles);
  for (let slot = 0; slot < Math.min(candles, asOf + 1); slot++) if (!first.some((b) => b[0] === slot)) return { missing: slot };
  const high = Math.max(...first.map((b) => b[2]));
  const low = Math.min(...first.map((b) => b[3]));
  return asOf < candles - 1 ? { forming: true, high, low } : { high, low, exits: exitsOf(bars, high, low, candles) };
}

// ---------------------------------------------------------------- the answer

/** Why a stock is not in the picture. The first ones are the stage's own reasons. */
export type MotionReason = 'scan_off' | 'not_scanned' | 'candles_unreachable' | 'no_candles' | 'older_session' | 'unreadable';

export interface MotionStock {
  symbol: string;
  name: string;
  sector: string | null;
  previousClose: number;
  /** Close of each 5-minute candle up to the moment of the picture; null is a missing candle. */
  closes: (number | null)[];
  /** Its candles stop well before the others'. */
  behind: boolean;
  opening: Record<OpeningKey, OpeningRange>;
  /** Yesterday's range, or why it is not known: `adjusted` when the price basis changed overnight (a split or bonus). */
  before: (Range & { day: string }) | { unavailable: 'no_day' | 'adjusted' };
}

export interface MoneySector {
  name: string;
  of: number;
  /** Crore rupees so far, and in each 15 minutes. */
  crore: number;
  parts: number[];
  /** Move from the previous close, weighted by rupees traded. */
  changePct: number;
  /** The most traded of its stocks. */
  stocks: { symbol: string; crore: number; changePct: number }[];
}

export interface BusyStock {
  symbol: string;
  name: string;
  sector: string | null;
  /** Volume of the newest candle against the usual one at that time. */
  ratio: number;
  /** Move of that candle's close from the close before it, in percent. */
  movePct: number;
  /** The last hour: [slot, close, volume, usual volume]. */
  hour: [number, number, number, number | null][];
}

export interface MotionOk {
  status: 'ok';
  rulesVersion: string;
  session: string;
  sessionLive: boolean;
  marketOpen: boolean;
  stale: boolean;
  slots: number;
  /** The newest candle that nearly every stock has; the pictures stand at its close. Null before the first one. */
  asOf: number | null;
  scan: { enabled: boolean; paused: boolean; lastScanAt: string | null };
  stocks: MotionStock[];
  left: { symbol: string; reason: MotionReason }[];
  money: { crore: number; sectors: MoneySector[] };
  /** For each candle: stocks above, below and at yesterday's close; and NIFTY 50 in percent, when it was read. */
  tide: { counts: [number, number, number][]; nifty: (number | null)[] | null };
  /** `sessions`: the least number of earlier days a usual volume here is taken from; null when none is known. */
  busy: { sessions: number | null; stocks: BusyStock[] };
}

/** This share of the stocks has to have a candle before the pictures move on to it. */
const COMMON = 0.9;
/** Behind by more candles than this is late, the same allowance as on the stage. */
const LATE = 3;
export const MONEY_PART = 3;
const MONEY_SECTORS = 12;
const MONEY_STOCKS = 6;
export const OTHER = 'Other';
const BUSY = 8;
const HOUR = 12;
/** A gap between yesterday's last candle and the feed's previous close above this is a new price basis, not a move. */
const NEW_BASIS = 0.1;

const two = (n: number) => Math.round(n * 100) / 100;
const pct = (to: number, from: number) => two((to / from - 1) * 100);

/** The newest candle that nearly all stocks have. During a scan the first ones are a candle ahead. */
export function commonSlot(lasts: readonly number[]): number | null {
  if (lasts.length === 0) return null;
  const top = Math.max(...lasts);
  const running = lasts.filter((s) => s >= top - LATE);
  running.sort((a, b) => b - a);
  return running[Math.ceil(running.length * COMMON) - 1];
}

interface Read { symbol: string; name: string; sector: string | null; previousClose: number; bars: StageBar[]; behind: boolean; baseline: Baseline | null }

export function buildMotion(
  intel: MarketIntelOk,
  universe: UniverseRead,
  rows: readonly StageRow[],
  snaps: readonly SnapshotRow[],
  baselines: ReadonlyMap<string, unknown>,
  opts: { scanOn: boolean; paused: boolean; now: number; sectorOf?: ReadonlyMap<string, string>; nifty?: { previousClose: number } | null },
): MotionOk {
  const stored = new Map(rows.map((r) => [r.symbol, r]));
  const scanned = new Map(snaps.map((s) => [s.symbol, s]));
  const left: MotionOk['left'] = [];
  const all: Read[] = [];
  let lastScan = 0;
  for (const q of universe.quotes) {
    const row = stored.get(q.symbol);
    const history = stageHistory(row, intel.session, q.previousClose, { scanOn: opts.scanOn, marketOpen: intel.marketOpen, now: opts.now, scanned: scanned.get(q.symbol) });
    if (history.status !== 'ok') { left.push({ symbol: q.symbol, reason: history.reason }); continue; }
    lastScan = Math.max(lastScan, row!.scannedAt.getTime());
    all.push({ symbol: q.symbol, name: q.name, sector: opts.sectorOf?.get(q.symbol) ?? null, previousClose: q.previousClose, bars: row!.bars as StageBar[], behind: false, baseline: readBaseline(baselines.get(q.symbol), intel.session) });
  }
  const lastOf = (r: Read) => r.bars[r.bars.length - 1][0];
  const asOf = commonSlot(all.map(lastOf));
  // Every stock stands at the same moment: a candle that only a few have yet is not shown.
  const at = asOf ?? -1;
  const reads = all.flatMap((r) => {
    const bars = r.bars.filter((b) => b[0] <= at);
    return bars.length ? [{ ...r, bars, behind: at - lastOf(r) > LATE }] : [];
  });
  const niftyRow = opts.nifty ? stored.get('NIFTY') : undefined;
  const nifty = niftyRow && opts.nifty ? stageHistory(niftyRow, intel.session, opts.nifty.previousClose, { scanOn: opts.scanOn, marketOpen: intel.marketOpen, now: opts.now }) : null;
  return {
    status: 'ok',
    rulesVersion: MOTION_RULES_VERSION,
    session: intel.session,
    sessionLive: intel.sessionLive,
    marketOpen: intel.marketOpen,
    stale: intel.stale,
    slots: STAGE_SLOTS,
    asOf,
    scan: { enabled: opts.scanOn, paused: opts.scanOn && opts.paused, lastScanAt: lastScan ? new Date(lastScan).toISOString() : null },
    stocks: reads.map((r) => stockOf(r, at)),
    left,
    money: moneyOf(reads, at),
    tide: { counts: tideOf(reads, at), nifty: nifty?.status === 'ok' ? nifty.path.slice(0, at + 1) : null },
    busy: busyOf(reads, at),
  };
}

function stockOf(r: Read, at: number): MotionStock {
  const closes = new Array<number | null>(at + 1).fill(null);
  for (const b of r.bars) closes[b[0]] = b[4];
  const b = r.baseline;
  const before: MotionStock['before'] = !b
    ? { unavailable: 'no_day' }
    : Math.abs(b.close / r.previousClose - 1) > NEW_BASIS
      ? { unavailable: 'adjusted' }
      : { day: b.day, high: b.high, low: b.low, exits: exitsOf(r.bars, b.high, b.low, 0) };
  return {
    symbol: r.symbol, name: r.name, sector: r.sector, previousClose: r.previousClose, closes, behind: r.behind,
    opening: { m30: openingOf(r.bars, OPENING.m30, at), m15: openingOf(r.bars, OPENING.m15, at) },
    before,
  };
}

/** Rupees of a candle: its volume at its average price, in crore. */
const croreOf = ([, o, h, l, c, v]: StageBar) => (v * (o + h + l + c)) / 4 / 1e7;

function moneyOf(reads: readonly Read[], at: number): MotionOk['money'] {
  const parts = Math.floor(Math.max(0, at) / MONEY_PART) + 1;
  const stocks = reads.map((r) => ({ r, crore: r.bars.reduce((s, b) => s + croreOf(b), 0), changePct: pct(r.bars[r.bars.length - 1][4], r.previousClose) }));
  const by = new Map<string, typeof stocks>();
  for (const s of stocks) { const name = s.r.sector ?? OTHER; by.set(name, [...(by.get(name) ?? []), s]); }
  const total = (list: typeof stocks) => list.reduce((s, x) => s + x.crore, 0);
  const named = [...by].filter(([name]) => name !== OTHER).sort((a, b) => total(b[1]) - total(a[1]) || (a[0] < b[0] ? -1 : 1));
  // The smallest sectors flow together, so that every stream can be seen.
  const rest = [...(by.get(OTHER) ?? []), ...named.splice(MONEY_SECTORS - 1).flatMap(([, list]) => list)];
  if (rest.length) named.push([OTHER, rest]);
  const sectors = named.map(([name, list]): MoneySector => {
    const sums = new Array<number>(parts).fill(0);
    for (const { r } of list) for (const b of r.bars) sums[Math.floor(b[0] / MONEY_PART)] += croreOf(b);
    const crore = total(list);
    return {
      name, of: list.length, crore: two(crore), parts: sums.map(two),
      changePct: crore > 0 ? two(list.reduce((s, x) => s + x.crore * x.changePct, 0) / crore) : 0,
      stocks: [...list].sort((a, b) => b.crore - a.crore).slice(0, MONEY_STOCKS).map((x) => ({ symbol: x.r.symbol, crore: two(x.crore), changePct: x.changePct })),
    };
  });
  return { crore: two(total(stocks)), sectors };
}

function tideOf(reads: readonly Read[], at: number): [number, number, number][] {
  const counts = Array.from({ length: at + 1 }, (): [number, number, number] => [0, 0, 0]);
  for (const r of reads) for (const b of r.bars) counts[b[0]][b[4] > r.previousClose ? 0 : b[4] < r.previousClose ? 1 : 2] += 1;
  return counts;
}

/** The stocks whose newest candle traded furthest above its usual volume at that time. Which way the price went plays no part. */
function busyOf(reads: readonly Read[], at: number): MotionOk['busy'] {
  const known = reads.filter((r) => r.baseline && r.baseline.usual[at]);
  const stocks = known.flatMap((r): BusyStock[] => {
    const i = r.bars.findIndex((b) => b[0] === at);
    if (i < 0) return [];
    const usual = r.baseline!.usual;
    const from = i > 0 ? r.bars[i - 1][4] : r.previousClose;
    const ratio = two(r.bars[i][5] / usual[at]!);
    if (ratio <= 1) return [];
    return [{ symbol: r.symbol, name: r.name, sector: r.sector, ratio, movePct: pct(r.bars[i][4], from), hour: r.bars.filter((b) => b[0] > at - HOUR).map((b) => [b[0], b[4], b[5], usual[b[0]]]) }];
  });
  stocks.sort((a, b) => b.ratio - a.ratio || (a.symbol < b.symbol ? -1 : 1));
  return { sessions: known.length ? Math.min(...known.map((r) => r.baseline!.sessions)) : null, stocks: stocks.slice(0, BUSY) };
}

// ------------------------------------------------------- calm and restless

/** Sessions a normal day is taken from. */
export const CALM_DAYS = 60;
export interface CalmStock {
  symbol: string;
  name: string;
  sector: string | null;
  /** Average distance between the day's low and high, in percent of the close before. */
  dayPct: number;
  /** The last stored close. */
  close: number;
}
export type CalmAnswer =
  | { status: 'ok'; enabled: boolean; days: number; day: string | null; stocks: CalmStock[]; /** With fewer stored days than needed. */ short: { symbol: string; days: number }[] }
  | { status: 'disabled'; reason: string };
