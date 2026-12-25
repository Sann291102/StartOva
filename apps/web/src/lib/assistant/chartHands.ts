import { runStudy, SEES, type IndicatorLines } from '../charts/studies/run';
import { usualRange } from '../charts/studies/bars';
import { finishedBars } from '../charts/studies/kit';
import type { Candle } from '@startova/types';
import { drawnLevels, explainEnd, explainLevel, levelsFor, levelsInWords, levelSource, noLevels, STRENGTH_RULE, toLevelDrawings } from '../charts/levelDrawings';
import { judgeZone, LEAST_BARS, readLevels, SIDES, type LevelRequest, type Side } from '../charts/levels';
import { appliedLayerNames } from '../charts/appliedLayers';
import { STUDY_FACTS, STUDY_NEEDS, STUDY_WORDS, type StudyId } from '../charts/studies/catalogue';
import { loadFacts } from '../charts/studies/facts';
import { DETECTORS } from '../charts/detectors';
import type { VisibleRange } from '../charts/fvg';
import { candleTime, type ChartDrawing } from '../charts/drawings';
import { motionWanted } from '../charts/motion/usePlay';
import { MAIN_LINE, readIndicator } from '../charts/indicatorReadings';
import { rememberStep, takeReplaced, takeStep, type TaraStep } from '../charts/taraSteps';
import { AVERAGE_TYPES, averageLength, getVelaController, libraryIndicator, velaIndicatorLabel, type VelaChartController } from '../charts/vela/chartControl';
import { useWorkspaceStore } from '../store/workspaceStore';
import type { AssistantAction } from './types';

/**
 * Tara's hands on the chart: what the chart actions of a plan do, and the sentence that
 * goes with it. She draws, switches indicators on and off, and takes her own work back.
 * There is nothing here that could reach an order.
 */
export type Answer = (text: string, steps: string[], more?: { draws?: boolean; disclaimer?: boolean }) => void;

/**
 * What had nothing to draw when it ran last. The check after a plan reads it, so that
 * "looked, there is none" or "not enough bars" is a finished step with an answer, and not
 * a failure. By name, because the next question may come before the check of this one.
 */
const empty = new Set<string>();
export const nothingFor = (): string[] => Array.from(empty);
export const foundNothing = (id: string) => { empty.add(id); };
export const foundSomething = (id: string) => { empty.delete(id); };

const store = () => useWorkspaceStore.getState();
export const drawingsOn = (seriesKey: string): ChartDrawing[] => {
  const { chartDrawings } = store();
  return chartDrawings?.seriesKey === seriesKey ? chartDrawings.drawings : [];
};
export const hasDrawn = (seriesKey: string, source: string) => drawingsOn(seriesKey).some((d) => d.source === source);

/** The bars to draw on, or null after saying why there are none. */
export function barsToDrawOn(answer: Answer) {
  const { chartSeries, chartContext } = store();
  if (chartContext?.surface === 'embed') {
    answer('This chart comes from TradingView, so I can’t draw on it. I can draw on the chart of any stock or index in Trade.', ['The chart is a TradingView window: nothing of ours can be placed on it']);
  } else if (chartContext && !chartContext.barCount) {
    answer('The chart is still loading its bars. Ask me again in a moment.', ['The chart is open, its bars are not there yet']);
  } else if (chartContext && !chartContext.drawable) {
    answer(`I can read ${chartContext.symbol}, but I can’t draw on this chart.`, ['The active chart does not take drawings']);
  } else if (!chartSeries?.candles.length) {
    answer("I don't have any chart data loaded yet — open a chart and ask me again.", ['No series published by the chart']);
  } else {
    return chartSeries;
  }
  return null;
}

/** Another chart is open by now. The answer would be about the wrong bars, so she says that instead. */
function gone(id: string, answer: Answer): void {
  foundNothing(id);
  answer('You opened another chart meanwhile, so I stopped. Ask me again and I will look at this one.', ['The chart changed while I was working on it']);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The chart calculates an indicator after it is added. Up to two seconds, then without its values. */
async function whenRead(ctrl: VelaChartController, id: string) {
  for (let i = 0; i < 40; i++) {
    const reading = ctrl.read(id);
    if (reading?.lines.some((l) => l.points.some((p) => p.value !== null))) return reading;
    // A volume layer has no lines at all: its words come from the bars.
    if (reading && !reading.lines.length && i > 4) return reading;
    await wait(50);
  }
  return ctrl.read(id);
}

/** Lengths for "one more average", in the order people usually add them. */
const USUAL_AVERAGES = [20, 50, 10, 100, 200] as const;
/** More averages than this on one chart can no longer be read. */
const MOST_AVERAGES = 3;
const nameOf = (type: string, bars: number | null | undefined) => (bars ? `${velaIndicatorLabel(type)} ${bars}` : velaIndicatorLabel(type));

export async function indicatorOn(action: Extract<AssistantAction, { type: 'velaIndicator' }>, answer: Answer): Promise<void> {
  const { chartContext, chartSeries } = store();
  const key = chartContext?.seriesKey;
  const ctrl = getVelaController(key);
  const label = nameOf(action.indicator, action.length);
  if (!ctrl || !key) {
    answer(`I need an open Trade chart before I can ${action.op === 'add' ? 'add' : 'remove'} ${label}.`, ['No interactive Vela chart registered for the active chart']);
    return;
  }
  if (action.op === 'remove' && action.indicator === 'all') {
    const there = Array.from(new Set(ctrl.listIndicators()));
    const lengths = ctrl.averages(), removed = there.flatMap((type) => {
      const own = lengths.filter((a) => a.type === type);
      return own.length ? own.map((a) => ({ type, inputs: a.length ? { length: a.length } : undefined, label: nameOf(type, a.length) })) : [{ type, label: velaIndicatorLabel(type) }];
    });
    for (const t of there) ctrl.removeIndicator(t);
    if (removed.length) rememberStep({ seriesKey: key, removed });
    answer(there.length ? `Taken off: ${there.map(velaIndicatorLabel).join(', ')}. Drawings stay.` : 'There is no indicator on this chart.', [`Removed ${there.length} indicators`]);
    return;
  }
  const { type, inputs } = libraryIndicator(action.indicator);
  if (action.op === 'remove') {
    const { removed } = ctrl.removeIndicator(type);
    answer(removed > 0 ? `Removed ${label}.` : `${label} wasn't on the chart.`, [`Removed ${removed} instance(s) of ${type}`]);
    return;
  }

  const average = AVERAGE_TYPES.includes(action.indicator);
  // "One more": the first usual length that is not there yet.
  const length = averageLength(action.length) ?? (action.more ? (USUAL_AVERAGES.find((n) => !ctrl.averages().some((a) => a.length === n)) ?? 200) : null);
  const full = nameOf(action.indicator, length);
  const bars = chartContext?.barCount ?? 0;
  if (length && bars < length) {
    foundNothing(action.indicator);
    answer(`An average of ${length} bars needs ${length} bars. This chart has ${bars}. A shorter one fits, or a smaller candle time with more bars.`, [`${bars} bars on the chart, ${length} needed`]);
    return;
  }

  // The library's own list says whether this market has what the indicator needs.
  const info = (await ctrl.availableIndicators()).find((i) => i.type === type);
  if (getVelaController(key) !== ctrl) return gone(action.indicator, answer);
  if (!info?.supported) {
    foundNothing(action.indicator);
    answer(info ? `${info.title} isn't supported on this symbol's data feed.` : `"${full}" is not a built-in indicator on this chart.`, [`Indicator "${type}" ${info ? 'unsupported on current symbol' : 'not found in Vela catalog'}`]);
    return;
  }

  // Three averages can be read. For a fourth, the oldest one makes room, and it is said.
  const there = average && length ? ctrl.averages() : [];
  // The library hides moves under 5%, which is every move of an index within a day. A few usual bars of this chart are the measure instead.
  const smallest = action.indicator === 'zigzag' ? zigzagPercent(chartSeries?.candles ?? []) : null;
  if (smallest) ctrl.removeIndicator(type);
  const settings = { ...(smallest ? { deviation: smallest } : {}), ...inputs, ...(length ? { length } : {}), ...(action.percent ? { percent: action.percent } : {}) };
  const res = ctrl.addIndicator(type, Object.keys(settings).length ? settings : undefined);
  if (!res.ok || !res.id) {
    answer(`Couldn't add ${info.title}: ${res.error ?? 'unknown error'}.`, [`Failed to add ${type}`]);
    return;
  }
  foundSomething(action.indicator);
  let replaced: TaraStep['replaced'];
  const oldest = there.length >= MOST_AVERAGES ? there[0] : undefined;
  if (res.isNew && oldest && ctrl.removeById(oldest.id)) {
    replaced = { type: oldest.type, inputs: oldest.length ? { length: oldest.length } : undefined, label: nameOf(oldest.type, oldest.length) };
  }
  if (res.isNew) rememberStep({ seriesKey: key, added: [{ id: res.id, label: full }], replaced });

  const reading = await whenRead(ctrl, res.id);
  if (getVelaController(key) !== ctrl) return gone(action.indicator, answer);
  const says = readIndicator(action.indicator, full, reading, chartSeries?.candles ?? [], length ?? (average ? ctrl.averages().find((a) => a.id === res.id)?.length ?? null : null));
  const draws = ctrl.follow(res.id, MAIN_LINE[action.indicator]);
  answer(
    `${replaced ? `Three averages are enough to read. I added ${full} and took away ${replaced.label}. Say “keep both” if you want it back. ` : ''}${says}`,
    [res.isNew ? `Added ${type}` : `${type} was on the chart already`, 'Read the values the chart shows'],
    { draws, disclaimer: true },
  );
}

/** The smallest move the zigzag shows, in percent of the price: the size of a turn everywhere else (`turns`). */
export function zigzagPercent(candles: readonly Candle[]): number | null {
  const last = candles.at(-1)?.close, usual = usualRange(candles);
  return last && usual > 0 ? Math.max(0.05, Math.round((22_000 * usual) / last) / 100) : null;
}

/** The indicators of the last set on a chart. The next set takes their place. */
const lastSet = new Map<string, string[]>();
const SETS: readonly StudyId[] = ['trend-set', 'range-set'];
/** How fast a replay shows one bar. */
const REPLAY_MS = 90;

export async function lookFor(study: StudyId, answer: Answer): Promise<void> {
  const series = barsToDrawOn(answer);
  if (!series) return foundNothing(study);
  const { seriesKey, candles } = series;
  const added: NonNullable<TaraStep['added']> = [];
  const lines: Record<string, IndicatorLines> = {};

  const needs = STUDY_NEEDS[study] ?? [], follow: string[] = [], isSet = SETS.includes(study);
  if (needs.length) {
    const ctrl = getVelaController(seriesKey);
    if (!ctrl) { foundNothing(study); answer('I need an open Trade chart for that.', ['No interactive chart']); return; }
    if (isSet) for (const id of lastSet.get(seriesKey) ?? []) ctrl.removeById(id);
    for (const need of needs) {
      const res = ctrl.addIndicator(need.type, need.inputs);
      const reading = res.id ? await whenRead(ctrl, res.id) : null;
      if (res.id && res.isNew) added.push({ id: res.id, label: need.label });
      if (res.id) follow.push(res.id);
      // The chart keeps one value per bar, in the order of the bars.
      lines[need.as] = Object.fromEntries((reading?.lines ?? []).map((l) => [l.name, l.points.map((p) => p.value)]));
    }
    if (isSet) lastSet.set(seriesKey, added.map((a) => a.id));
    if (getVelaController(seriesKey) !== ctrl) return gone(study, answer);
  }

  const { chartContext } = store();
  const wanted = STUDY_FACTS[study];
  const facts = wanted ? await loadFacts(wanted, chartContext?.symbol ?? '') : undefined;
  const view = SEES.has(study) ? await settledView(seriesKey) : undefined;
  if (store().chartSeries?.seriesKey !== seriesKey) return gone(study, answer);
  const before = drawingsOn(seriesKey);
  const result = runStudy(study, { candles, lastPrice: series.lastPrice, drawings: before, fresh: chartContext?.fresh ?? 'none', now: new Date(), lines, venue: chartContext?.venue, facts, view });
  const drew = result.drawings.length > 0, hands = getVelaController(seriesKey), moving = motionWanted();
  const played = drew && result.replayFrom !== undefined && moving && !!hands;
  if (played) await hands?.replay(candleTime(candles[result.replayFrom!]!), REPLAY_MS);
  if (drew && result.closer) {
    const last = candles.length - 1, step = candles.length > 1 ? candleTime(candles[last]!) - candleTime(candles[last - 1]!) : 0;
    // Room on the right when the bars end before the view does.
    await hands?.closer({ from: candleTime(candles[Math.max(0, result.closer.from)]!), to: candleTime(candles[Math.min(last, result.closer.to)]!) + Math.max(0, result.closer.to - last) * step }, moving);
  }
  if (store().chartSeries?.seriesKey !== seriesKey) return gone(study, answer);
  if (drew) foundSomething(study); else foundNothing(study);
  if (drew || added.length || hasDrawn(seriesKey, study)) rememberStep({ seriesKey, before, added });
  // Also when there is nothing: an older run must not stay under an answer that says no.
  store().replaceChartDrawingsBySource(seriesKey, study, result.drawings);
  // A set has no drawing of ours: the star shows its first line instead.
  const shows = drew || (isSet && !!follow[0] && !!hands?.follow(follow[0]));
  const also = study === 'explain' ? onChart(seriesKey, before.filter((d) => d.source !== study)) : null;
  answer((!played && result.sayStill ? result.sayStill : result.say) + (also ? ` ${also}` : ''), result.steps, { draws: shows, disclaimer: true });
}

/** The part of the chart on screen, once it stands still: a chart that was just opened still moves to its bars. */
async function settledView(seriesKey: string): Promise<VisibleRange | null> {
  let last: VisibleRange | null = null;
  for (let i = 0; i < 40; i++) {
    const now = getVelaController(seriesKey)?.view() ?? null;
    if (now && last && now.from === last.from && now.to === last.to) return now;
    last = now;
    await wait(60);
  }
  return last;
}

/** Find something on the part of the chart the person sees, and draw only what they asked for. */
export async function detectOn({ detector, request }: Extract<AssistantAction, { type: 'chartDetect' }>, answer: Answer): Promise<void> {
  const spec = DETECTORS[detector];
  const open = barsToDrawOn(answer);
  if (!open) return foundNothing(detector);
  const { seriesKey } = open;
  const view = await settledView(seriesKey);
  // The newest bars: some may have arrived while she waited for the chart.
  const series = store().chartSeries;
  if (series?.seriesKey !== seriesKey) return gone(detector, answer);
  if (!view) {
    foundNothing(detector);
    answer('I cannot see which part of the chart is on screen, so I drew nothing. Ask me again in a moment.', ['The chart did not say what it shows']);
    return;
  }
  const { drawings, summary, steps } = spec.run(series.candles, view, request);
  const before = drawingsOn(seriesKey);
  if (drawings.length || before.some((d) => d.tag === spec.tag)) rememberStep({ seriesKey, before });
  if (drawings.length) foundSomething(detector); else foundNothing(detector);
  // Also when there is nothing: older zones must not stay under an answer that says no.
  store().replaceChartDrawings(seriesKey, spec.tag, drawings);
  answer(summary, steps, { draws: drawings.length > 0, disclaimer: true });
}

/** What is on the chart already: her layers, the indicators, and what the person drew. */
function onChart(seriesKey: string, drawings: readonly ChartDrawing[]): string | null {
  const ctrl = getVelaController(seriesKey), own = ctrl?.toolsOn().length ?? 0;
  const names = [...appliedLayerNames(drawings), ...Array.from(new Set(ctrl?.listIndicators() ?? [])).map(velaIndicatorLabel)];
  if (own) names.push(own === 1 ? 'one drawing of yours' : `${own} drawings of yours`);
  return names.length ? `On the chart now: ${names.join(', ')}.` : null;
}

/** Take the drawing of one study off, and nothing else. */
export function studyOff(study: StudyId, answer: Answer): void {
  const key = store().chartSeries?.seriesKey, name = STUDY_WORDS[study].name;
  if (!key || !hasDrawn(key, study)) { answer(`${name}: I have not drawn that on this chart.`, ['None of it here']); return; }
  rememberStep({ seriesKey: key, before: drawingsOn(key) });
  store().replaceChartDrawingsBySource(key, study, []);
  answer(`${name}: gone. Everything else stays.`, [`Removed the ${study} drawing`]);
}

// --- support and resistance ------------------------------------------------

/** How the levels were asked for last, and on which page. On another chart of that page they are measured again. */
let asked: { request: LevelRequest; route: string } | null = null;
/** Charts she is measuring right now. */
const measuring = new Set<string>();
const route = () => (typeof window === 'undefined' ? '' : window.location.pathname);
const both = (sides: readonly Side[]) => (sides.length > 1 ? 'support and resistance' : sides[0]!);

/** The finished bars and the part of them on screen, or null after saying why there is none. */
async function levelBars(sides: readonly Side[], answer: Answer) {
  const fail = () => { for (const s of sides) foundNothing(levelSource(s)); return null; };
  const open = barsToDrawOn(answer);
  if (!open) return fail();
  const { seriesKey } = open;
  const view = await settledView(seriesKey), { chartSeries: series, chartContext } = store();
  if (series?.seriesKey !== seriesKey) { fail(); gone(levelSource(sides[0]!), answer); return null; }
  if (!view) { answer('I cannot see which part of the chart is on screen, so I drew nothing. Ask me again in a moment.', ['The chart did not say what it shows']); return fail(); }
  const candles = finishedBars({ candles: series.candles, fresh: chartContext?.fresh ?? 'none', now: new Date() });
  return { seriesKey, candles, read: readLevels(candles, view) };
}

async function drawLevels(sides: readonly Side[], request: LevelRequest, answer: Answer, lead = ''): Promise<void> {
  const at = store().chartSeries?.seriesKey;
  if (at) measuring.add(at);
  try {
    const bars = await levelBars(sides, answer);
    if (!bars) return;
    const { seriesKey, candles, read } = bars, before = drawingsOn(seriesKey);
    const none = !('zones' in read), had = sides.some((s) => hasDrawn(seriesKey, levelSource(s)));
    if (!none || had) rememberStep({ seriesKey, before });
    let drew = false;
    for (const side of sides) {
      const { stand, broken } = none ? { stand: [], broken: [] } : levelsFor(read, side, request);
      // Also when there is nothing: older zones must not stay under an answer that says no.
      store().replaceChartDrawingsBySource(seriesKey, levelSource(side), toLevelDrawings([...stand, ...broken], candles));
      if (stand.length || broken.length) { foundSomething(levelSource(side)); drew = true; } else foundNothing(levelSource(side));
    }
    asked = { request, route: route() };
    if (none) { answer(lead + noLevels(read, LEAST_BARS), ['Too little on screen to measure']); return; }
    answer(lead + levelsInWords(read, sides, request), [`Read the ${read.to - read.from + 1} finished bars on screen`, `Found ${sides.map((s) => `${read.zones.filter((z) => z.side === s).length} ${s}`).join(' and ')}, ${read.broken.filter((z) => sides.includes(z.side)).length} broken`, STRENGTH_RULE], { draws: drew, disclaimer: true });
  } finally {
    if (at) measuring.delete(at);
  }
}

async function explainLevels(sides: readonly Side[], answer: Answer): Promise<void> {
  const seriesKey = store().chartSeries?.seriesKey;
  // Asked about a level before one is drawn: then it is drawn first.
  if (seriesKey && !sides.some((s) => drawnLevels(drawingsOn(seriesKey), s).length)) await drawLevels(sides, { scope: 'main' }, () => {});
  const bars = await levelBars(sides, answer);
  if (!bars) return;
  const { candles, read } = bars, there = sides.flatMap((s) => drawnLevels(drawingsOn(bars.seriesKey), s));
  if (!('zones' in read) || !there.length) { answer('zones' in read ? `There is no ${both(sides)} on this chart to explain.` : noLevels(read, LEAST_BARS), ['No level to read']); return; }
  const zones = there.map((d) => judgeZone(candles, d.side, d.top, d.bottom, read));
  answer(`${zones.map((z) => explainLevel(z, candles, read)).join('\n\n')}\n\n${explainEnd}`, [`Read ${zones.length} drawn ${zones.length === 1 ? 'level' : 'levels'} again on the bars of now`, STRENGTH_RULE], { disclaimer: true });
}

function levelsOff(sides: readonly Side[], answer: Answer): void {
  const key = store().chartSeries?.seriesKey;
  // The nearest one and the check of one are drawings of that side too.
  const owned = sides.flatMap((s) => [levelSource(s), `nearest-${s}`, `${s}-check`]);
  const before = key ? drawingsOn(key) : [];
  if (!key || !before.some((d) => d.source && owned.includes(d.source))) { answer(`There is no ${both(sides)} of mine on this chart.`, ['None of these drawings here']); return; }
  rememberStep({ seriesKey: key, before });
  for (const source of owned) store().replaceChartDrawingsBySource(key, source, []);
  const left = SIDES.filter((s) => !sides.includes(s) && hasDrawn(key, levelSource(s)));
  answer(`${both(sides)[0]!.toUpperCase()}${both(sides).slice(1)} is off the chart.${left.length ? ` ${left[0]![0]!.toUpperCase()}${left[0]!.slice(1)} stays.` : ''}`, [`Removed ${before.length - drawingsOn(key).length} shapes`]);
}

export async function levels({ op = 'draw', side, scope = 'main', count }: Extract<AssistantAction, { type: 'chartIndicator' }>, answer: Answer): Promise<void> {
  const sides = side ? [side] : SIDES;
  if (op === 'remove') return levelsOff(sides, answer);
  if (op === 'explain') return explainLevels(sides, answer);
  if (op === 'draw') return drawLevels(sides, { scope, count }, answer);
  // Again: the sides that are there, the way they were asked for. After a change of chart nothing is there yet.
  const key = store().chartSeries?.seriesKey, there = key ? SIDES.filter((s) => hasDrawn(key, levelSource(s))) : [];
  return drawLevels(side || !there.length ? (carried ?? sides) : there, asked?.request ?? { scope }, answer);
}

/** The sides that were on the chart before it changed, until they are measured on the new one. */
let carried: readonly Side[] | null = null;

/**
 * Levels belong to their bars. When the instrument or the candle time changes, the old ones
 * go with the old bars, and the same sides are measured on the new chart.
 */
export function followLevels(answer: Answer): () => void {
  return useWorkspaceStore.subscribe((now, was) => {
    const key = now.chartSeries?.seriesKey, old = was.chartDrawings;
    if (!key || !old || old.seriesKey === key || now.chartDrawings?.seriesKey === old.seriesKey) return;
    const sides = SIDES.filter((s) => old.drawings.some((d) => d.source === levelSource(s)));
    if (!sides.length || !asked || asked.route !== route()) return;
    carried = sides;
    const { request } = asked;
    void (async () => {
      // A request in words may be on its way for the same chart. It goes first.
      await wait(900);
      while (measuring.has(key)) await wait(100);
      const { chartSeries, chartContext } = store(), mine = chartSeries?.seriesKey === key;
      if (carried === sides) carried = null;
      if (!mine || !chartContext?.drawable || sides.some((s) => hasDrawn(key, levelSource(s)))) return;
      await drawLevels(sides, request, answer, `The chart is ${chartContext.symbol} on ${chartContext.timeframe} now, so I measured again. `);
    })();
  });
}

export function ownDrawings(op: 'clear' | 'undo' | 'keep' | 'list', answer: Answer): void {
  const { chartSeries, chartContext, setChartDrawings } = store();
  const key = chartSeries?.seriesKey;
  if (!key) { answer('There is no chart open that I drew on.', ['No series published by the chart']); return; }
  const ctrl = getVelaController(chartContext?.seriesKey);
  const here = drawingsOn(key);

  if (op === 'list') { answer(onChart(key, here) ?? 'Nothing is drawn on this chart, and no indicator is on.', ['Read the drawings and indicators of this chart']); return; }
  if (op === 'clear') {
    const kept = here.filter((d) => d.tag === 'user');
    if (kept.length === here.length) { answer('I have nothing on this chart. Drawings you made yourself stay as they are.', ['None of my drawings here']); return; }
    rememberStep({ seriesKey: key, before: here });
    setChartDrawings(key, kept);
    answer('My drawings are gone. The ones you made yourself stay.', [`Removed ${here.length - kept.length} shapes`]);
    return;
  }
  if (op === 'keep') {
    const back = takeReplaced(key);
    const res = back ? ctrl?.addIndicator(back.type, back.inputs) : undefined;
    answer(back && res?.ok ? `${back.label} is back.` : 'There is no average to bring back.', [back ? `Added ${back.type} again` : 'None was taken away']);
    return;
  }

  const step = takeStep(key);
  if (!step) { answer('There is nothing of mine to take back on this chart.', ['No earlier request on this chart']); return; }
  for (const { id } of step.added ?? []) ctrl?.removeById(id);
  if (step.replaced) ctrl?.addIndicator(step.replaced.type, step.replaced.inputs);
  if (step.before) setChartDrawings(key, step.before);
  if (step.removed) {
    for (const { type, inputs } of step.removed) ctrl?.addIndicator(type, inputs);
    answer(`Back on the chart: ${step.removed.map((r) => r.label).join(', ')}. Colours and other settings are the usual ones.`, [`Added ${step.removed.length} indicators again`]);
    return;
  }
  const off = (step.added ?? []).map((a) => a.label).join(' and ');
  if (step.before) {
    const left = step.before.some((d) => d.tag !== 'user');
    answer(left ? 'I took back the last drawing and left the earlier ones.' : 'I took it back. No drawing of mine is left on the chart.', [`Put back the drawings from before${off ? `, took off ${off}` : ''}`]);
  } else {
    answer(`I took ${off} off${step.replaced ? ` and put ${step.replaced.label} back` : ''}.`, ['Removed the last indicator I added']);
  }
}
