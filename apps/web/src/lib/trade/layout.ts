/**
 * The layouts of the Trade page (board "Trade-Layouts"): which panels are open and
 * where they stand. Pure; `workspaceStore` keeps the open one and the account
 * remembers it (`layout` in the person's settings).
 */
export const TRADE_PANELS = {
  chart: 'Chart',
  orderTicket: 'Paper order',
  blotter: 'Positions, orders, trades',
  news: 'News',
  sentinel: 'Intelligence',
  optionChain: 'Option chain',
  watchlist: 'Watchlist',
  portfolio: 'Portfolio',
  learning: 'Learning',
  research: 'Research',
  depth: 'Market depth, no source',
} as const;
export type TradePanel = keyof typeof TRADE_PANELS;

/** `main` is the chart, `below` stands under it, `middle` beside it, `right` is the narrow column. */
export const PLACES = ['main', 'below', 'middle', 'right'] as const;
export type Place = (typeof PLACES)[number];

export interface PlacedPanel {
  kind: TradePanel;
  place: Place;
  order: number;
  open: boolean;
}

export interface TradeLayout {
  id: string;
  /** Changed by the person since it was chosen. */
  changed: boolean;
  /** Width of the narrow column, in pixels. */
  side: number;
  panels: PlacedPanel[];
}

export const SIDE = { normal: 320, step: 60, min: 280, max: 520 } as const;
const KINDS = Object.keys(TRADE_PANELS) as TradePanel[];
/** Where a panel comes back when it was closed from the start. */
const HOME: Record<TradePanel, Place> = { chart: 'main', orderTicket: 'right', blotter: 'below', news: 'right', sentinel: 'right', optionChain: 'middle', watchlist: 'right', portfolio: 'right', learning: 'right', research: 'right', depth: 'right' };

export interface LayoutChoice {
  id: string;
  name: string;
  about: string;
  /** A layout made for one time of candle sets it; the others leave it. */
  time?: '1m' | '1D';
  /** Opens Tara beside the page. */
  tara?: boolean;
  open: Partial<Record<TradePanel, Place>>;
}

export const LAYOUTS: readonly LayoutChoice[] = [
  { id: 'scalping', name: 'Scalping', about: 'Big 1-minute chart, ticket, positions', time: '1m', open: { chart: 'main', blotter: 'below', orderTicket: 'right' } },
  { id: 'swing', name: 'Swing', about: 'Daily chart, ticket, news, positions', time: '1D', open: { chart: 'main', blotter: 'below', orderTicket: 'right', sentinel: 'right', news: 'right' } },
  { id: 'options', name: 'Options', about: 'Chart beside the option chain', open: { chart: 'main', optionChain: 'middle', orderTicket: 'right' } },
  { id: 'learning', name: 'Learning', about: 'Chart with lesson and Tara', tara: true, open: { chart: 'main', learning: 'right' } },
  { id: 'research', name: 'Research', about: 'Chart, news, Intelligence', open: { chart: 'main', news: 'right', sentinel: 'right' } },
  { id: 'minimal', name: 'Minimal', about: 'Only the chart', open: { chart: 'main' } },
];
export const FIRST_LAYOUT = 'swing';

export function layoutOf(id: string): TradeLayout {
  const choice = LAYOUTS.find((l) => l.id === id) ?? LAYOUTS.find((l) => l.id === FIRST_LAYOUT)!;
  const open = Object.keys(choice.open) as TradePanel[];
  return {
    id: choice.id,
    changed: false,
    side: SIDE.normal,
    panels: KINDS.map((kind) => ({ kind, place: choice.open[kind] ?? HOME[kind], order: open.includes(kind) ? open.indexOf(kind) : open.length + KINDS.indexOf(kind), open: kind in choice.open })),
  };
}

export const panelsAt = (layout: Pick<TradeLayout, 'panels'>, place: Place) =>
  layout.panels.filter((p) => p.open && p.place === place).sort((a, b) => a.order - b.order);

const change = (l: TradeLayout, panels: PlacedPanel[]): TradeLayout => ({ ...l, panels, changed: true });
const last = (l: TradeLayout, place: Place) => Math.max(-1, ...l.panels.filter((p) => p.place === place).map((p) => p.order));

export function openPanel(l: TradeLayout, kind: TradePanel, open: boolean): TradeLayout {
  const p = l.panels.find((x) => x.kind === kind);
  if (!p || p.open === open) return l;
  return change(l, l.panels.map((x) => (x.kind === kind ? { ...x, open, order: open ? last(l, x.place) + 1 : x.order } : x)));
}

/** To a place, before the panel `before` or at its end. The chart keeps its place: everything stands around it. */
export function movePanel(l: TradeLayout, kind: TradePanel, place: Place, before?: TradePanel): TradeLayout {
  if (kind === 'chart' || place === 'main' || before === kind) return l;
  const rest = panelsAt(l, place).filter((p) => p.kind !== kind).map((p) => p.kind);
  const at = before ? rest.indexOf(before) : -1;
  const order = at >= 0 ? [...rest.slice(0, at), kind, ...rest.slice(at)] : [...rest, kind];
  return change(l, l.panels.map((p) => (order.includes(p.kind) ? { ...p, place, open: true, order: order.indexOf(p.kind) } : p)));
}

const inSide = (n: number) => Math.min(SIDE.max, Math.max(SIDE.min, Math.round(n)));
export function resizeSide(l: TradeLayout, side: number): TradeLayout {
  const next = inSide(side);
  return next === l.side ? l : { ...l, side: next, changed: true };
}

/** What the account answered, or null when it is not a layout. Unknown panels are dropped and missing ones stay closed. */
export function readLayout(raw: unknown): TradeLayout | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<Record<keyof TradeLayout, unknown>>;
  if (!Array.isArray(r.panels) || !LAYOUTS.some((l) => l.id === r.id)) return null;
  const base = layoutOf(r.id as string);
  const kept = new Map<TradePanel, PlacedPanel>();
  for (const p of r.panels as Array<Partial<PlacedPanel> | null>) {
    if (!p || !KINDS.includes(p.kind!) || !PLACES.includes(p.place!) || typeof p.order !== 'number' || !Number.isFinite(p.order)) continue;
    kept.set(p.kind!, { kind: p.kind!, place: p.kind === 'chart' ? 'main' : p.place === 'main' ? HOME[p.kind!] : p.place!, order: p.order, open: p.open === true });
  }
  return {
    ...base,
    changed: r.changed === true,
    side: typeof r.side === 'number' && Number.isFinite(r.side) ? inSide(r.side) : SIDE.normal,
    panels: base.panels.map((p) => kept.get(p.kind) ?? { ...p, open: false }),
  };
}
