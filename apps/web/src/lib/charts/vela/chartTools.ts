import { INDICATOR_GROUPS } from './indicatorGroups';

/**
 * The drawing tools of the chart library, by its own keys, for the search beside the
 * chart and for Tara. `place` is how she can put one there herself; without it she takes
 * the tool in hand and the person clicks the places.
 */
export interface ChartTool {
  id: string;
  label: string;
  /** Other names people use. */
  also?: readonly string[];
  place?: 'range' | 'start';
  /** Entry, stop and target: a person may draw it, Tara never. She does not know it. */
  own?: true;
}

const t = (id: string, label: string, ...also: string[]): ChartTool => ({ id, label, also });

export const CHART_TOOLS: readonly ChartTool[] = [
  { id: 'fixedrangevp', label: 'Fixed Range Volume Profile', also: ['fixed range volume', 'fixed range profile', 'range volume profile', 'fixed volume profile', 'fixed range', 'frvp'], place: 'range' },
  { id: 'anchoredvwap', label: 'Anchored VWAP', also: ['anchor vwap', 'avwap'], place: 'start' },
  { id: 'datepricerange', label: 'Date & Price Range', also: ['date and price range', 'price range', 'date range', 'ruler'], place: 'range' },
  t('trendline', 'Trend Line'), t('ray', 'Ray'), t('hline', 'Horizontal Line'), t('hray', 'Horizontal Ray'), t('vline', 'Vertical Line'), t('extendedline', 'Extended Line'), t('crossline', 'Cross Line'), t('infoline', 'Info Line'), t('trendangle', 'Trend Angle'), t('arrow', 'Arrow'),
  t('parallelchannel', 'Parallel Channel'), t('regressionchannel', 'Regression Channel', 'regression trend'), t('disjointchannel', 'Disjoint Channel'), t('flattopbottom', 'Flat Top/Bottom'),
  t('pitchfork', 'Pitchfork', "andrews pitchfork"), t('schiffpitchfork', 'Schiff Pitchfork'), t('modifiedschiffpitchfork', 'Modified Schiff Pitchfork'), t('insidepitchfork', 'Inside Pitchfork'),
  t('fibretracement', 'Fib Retracement', 'fibonacci retracement'), t('fibextension', 'Fib Extension', 'fibonacci extension'), t('fibextensiontrend', 'Trend-Based Fib Extension'), t('fibfan', 'Fib Fan'), t('fibtimezones', 'Fib Time Zones'), t('fibchannel', 'Fib Channel'), t('fibspeedfan', 'Fib Speed Resistance Fan'), t('trendfibtime', 'Trend-Based Fib Time'), t('fibcircles', 'Fib Circles'), t('fibarcs', 'Fib Speed Resistance Arcs', 'fib arcs'), t('fibwedge', 'Fib Wedge'), t('fibspiral', 'Fib Spiral'),
  t('gannfan', 'Gann Fan'), t('gannbox', 'Gann Box'), t('gannsquare', 'Gann Square'),
  t('box', 'Rectangle'), t('rotatedrect', 'Rotated Rectangle'), t('ellipse', 'Ellipse'), t('circle', 'Circle'), t('triangle', 'Triangle'), t('polyline', 'Polyline'), t('path', 'Path'), t('arc', 'Arc'), t('curve', 'Curve'), t('freehand', 'Brush', 'freehand', 'pencil'), t('highlighter', 'Highlighter'),
  t('text', 'Text'), t('note', 'Note'), t('callout', 'Callout'), t('pricenote', 'Price Note'), t('pricelabel', 'Price Label'), t('comment', 'Comment'), t('signpost', 'Signpost'), t('flagmark', 'Flag'), t('iconstamp', 'Icon'), t('arrowmarkup', 'Arrow Mark Up'), t('arrowmarkdown', 'Arrow Mark Down'),
  t('xabcd', 'XABCD Pattern'), t('abcd', 'ABCD Pattern'), t('elliottimpulse', 'Elliott Impulse Wave (1-5)', 'elliott wave'), t('elliottcorrection', 'Elliott Correction Wave (ABC)'), t('headshoulders', 'Head & Shoulders', 'head and shoulders'), t('gartley', 'Gartley'), t('bat', 'Bat'), t('butterfly', 'Butterfly'), t('crab', 'Crab'), t('shark', 'Shark'), t('cypher', 'Cypher'),
  t('fairvaluegap', 'Fair Value Gap', 'fvg'), t('orderblock', 'Order Block'), t('liquidity', 'Liquidity'),
  t('magnifier', 'Magnifier'),
  { id: 'position', label: 'Long/Short Position', also: ['long position', 'short position'], own: true },
];

/** What Tara knows. The position tool is not among them, so she cannot reach it by any words. */
export const TARA_TOOLS: ReadonlyMap<string, ChartTool> = new Map(CHART_TOOLS.filter((x) => !x.own).map((x) => [x.id, x]));

export interface ChartHit { kind: 'indicator' | 'tool'; id: string; label: string }

const plain = (s: string) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const groupOf = new Map(INDICATOR_GROUPS.flatMap((g) => g.types.map((type) => [type, plain(g.name)] as const)));

/**
 * One search over indicators and tools, best first: the name itself, then names that begin
 * with the words, then names that hold all of them, then a group such as "momentum".
 * `names` are the other names of an indicator ("bb" for Bollinger Bands).
 */
export function searchChart(words: string, indicators: ReadonlyArray<{ type: string; title: string }>, tools: Iterable<ChartTool>, names: (type: string) => readonly string[] = () => []): ChartHit[] {
  const w = plain(words);
  if (!w) return [];
  const parts = w.split(' ');
  const rank = (all: readonly string[], group = ''): number => {
    const known = all.map(plain);
    if (known.includes(w)) return 0;
    if (known.some((k) => k.startsWith(w))) return 1;
    if (known.some((k) => parts.every((p) => k.split(' ').some((x) => x.startsWith(p))))) return 2;
    if (group && parts.every((p) => group.startsWith(p) || p === 'indicator' || p === 'indicators')) return 3;
    return known.some((k) => k.includes(w)) ? 4 : -1;
  };
  const hits = [
    ...indicators.map((i) => ({ kind: 'indicator' as const, id: i.type, label: i.title, at: rank([i.title, i.type, ...names(i.type)], groupOf.get(i.type)) })),
    ...Array.from(tools, (x) => ({ kind: 'tool' as const, id: x.id, label: x.label, at: rank([x.label, ...(x.also ?? [])]) })),
  ];
  return hits.filter((h) => h.at >= 0).sort((a, b) => a.at - b.at || a.label.length - b.label.length || a.label.localeCompare(b.label)).map(({ at: _, ...h }) => h);
}
