import { middleOf, move, type StageDay } from './day';

/**
 * The day in a few steps, in words that are worked out from the figures. No step
 * says more than what happened, and none says what comes next. The names follow the
 * day: a market that rose has no "slide".
 */
export interface Step {
  name: string;
  /** The moments the step plays through. */
  from: number;
  to: number;
  title: string;
  text: string;
  /** Symbols that light up. */
  stocks?: string[];
  /** Two sectors that light up. */
  sectors?: [string, string];
  /** The last step: the person looks around. */
  free?: boolean;
}

/** Below this the line counts as flat: less than a twentieth of a percent. */
const FLAT = 0.05;

export interface Turn {
  /** The moment furthest from the start. */
  at: number;
  start: number;
  peak: number;
  end: number;
  /** Which way it went first. */
  way: 'down' | 'up' | 'flat';
  after: 'back' | 'beyond' | 'part' | 'on' | 'held';
}

/** The largest move away from the first value, and what followed it. Null without two values. */
export function turnOf(line: ReadonlyArray<number | null>): Turn | null {
  const first = line.findIndex((v) => v !== null);
  let last = line.length - 1;
  while (last > first && line[last] === null) last -= 1;
  if (first < 0 || last <= first) return null;
  const start = line[first]!;
  const end = line[last]!;
  let at = first;
  for (let k = first; k <= last; k += 1) if (line[k] !== null && Math.abs(line[k]! - start) > Math.abs(line[at]! - start)) at = k;
  const peak = line[at]!;
  const way = Math.abs(peak - start) < FLAT ? 'flat' : peak < start ? 'down' : 'up';
  const returned = Math.abs(end - peak) < FLAT ? 0 : (end - peak) / (start - peak);
  const after = at === last ? 'on' : returned <= 0 ? 'held' : returned > 1 + FLAT ? 'beyond' : returned > 0.9 ? 'back' : 'part';
  return { at, start, peak, end, way, after };
}

const opened = (v: number) => (v > FLAT ? 'opened higher' : v < -FLAT ? 'opened lower' : 'opened flat');

/** "It opened higher, slid until 11:40, then won part back." */
export function headline(t: Turn, label: (k: number) => string, now: boolean): string {
  if (t.way === 'flat') return `It ${opened(t.start)} and hardly moved`;
  const went = t.way === 'down' ? 'slid' : 'climbed';
  const part = t.way === 'down' ? { back: 'won it all back', beyond: 'won it back and more', part: 'won part back', held: 'stayed there' } : { back: 'gave it all back', beyond: 'gave it back and more', part: 'gave part back', held: 'stayed there' };
  const but = opened(t.start);
  return t.after === 'on' ? `It ${but} and ${went} ${now ? 'until now' : 'until the close'}` : `It ${but}, ${went} until ${label(t.at)}, then ${part[t.after]}`;
}

const secondName = (t: Turn) => (t.way === 'down' ? { back: 'The recovery', beyond: 'The recovery', part: 'The recovery', held: 'The rest', on: '' } : { back: 'The way back', beyond: 'The way back', part: 'The way back', held: 'The rest', on: '' })[t.after];

export function marketStory(day: StageDay): Step[] {
  const { last, label } = day;
  const n = day.stocks.length;
  const end = day.moment(last);
  const when = day.live ? 'now' : 'at the close';
  const free = (title: string): Step => ({ name: 'Your turn', from: last, to: last, free: true, title, text: 'Point at a line, a sector or a panel: all of it lights up together. Drag the strip under the lines to any moment of the day.' });
  if (day.slots < 2) return [free(`${end.up} of ${n} stocks are above yesterday’s close`)];

  const line = Array.from({ length: last + 1 }, (_, k) => day.moment(k).middle);
  const t = turnOf(line);
  const first = day.moment(0);
  const steps: Step[] = [{ name: 'The start', from: 0, to: 0, title: 'Every line starts at yesterday’s close', text: `That is the black line. By ${label(0)}, ${first.up} of ${first.order.length} stocks had moved above it and ${first.down} below.` }];
  if (t) {
    const turn = day.moment(t.at);
    const down = t.way === 'down';
    if (t.way !== 'flat') {
      steps.push({
        name: down ? 'The slide' : 'The climb', from: 0, to: t.at,
        title: `The market ${down ? 'slid' : 'climbed'} until ${t.at === last && day.live ? 'now' : label(t.at)}`,
        text: `Follow the bold line, the middle stock of all. It went from ${move(t.start)} to ${move(t.peak)}. ${turn.up} stocks were above yesterday’s close then, ${turn.down} below.`,
      });
      if (t.at < last) {
        steps.push({
          name: secondName(t), from: t.at, to: last,
          title: t.after === 'held' ? 'After that it stayed about there' : down ? (t.after === 'part' ? 'Then it won part of it back' : 'Then it won it back') : t.after === 'part' ? 'Then it gave part of it back' : 'Then it gave it back',
          text: `The middle stock is at ${move(end.middle)} ${when}. The bar counts: ${end.up} above, ${end.down} below, ${end.same} unchanged.`,
        });
      }
    } else steps.push({ name: 'The day', from: 0, to: last, title: 'The middle of the market hardly moved', text: `The middle stock stayed near ${move(end.middle)}. Single stocks moved more: look at the outer lines.` });
  }

  // The larger group stayed on its side is the ordinary one; the smaller tells more.
  const paths = day.stocks.filter((s) => s.path && s.path.length === day.slots && s.path.every((v) => v !== null));
  const above = paths.filter((s) => s.pct > 0 && s.path!.every((v) => v! > 0));
  const below = paths.filter((s) => s.pct < 0 && s.path!.every((v) => v! < 0));
  const odd = (end.middle ?? 0) >= 0 && below.length > 0 && t?.way !== 'down' ? { list: [...below].sort((a, b) => a.pct - b.pct), side: 'above', far: 'down' } : { list: [...above].sort((a, b) => b.pct - a.pct), side: 'below', far: 'up' };
  if (odd.list.length > 0) {
    const top = odd.list[0]!;
    steps.push({
      name: 'The exceptions', from: last, to: last, stocks: odd.list.map((s) => s.symbol),
      title: `${odd.list.length} ${odd.list.length === 1 ? 'stock' : 'stocks'} never closed a candle ${odd.side} it`,
      text: `All ${day.slots} candles ${odd.side === 'below' ? 'above' : 'below'} yesterday’s close. The furthest ${odd.far} is ${top.symbol}, at ${move(top.pct)}.`,
    });
  }

  const sectors = sectorMiddles(day);
  const best = sectors[0];
  const worst = sectors[sectors.length - 1];
  if (best && worst && sectors.length > 1) {
    steps.push({
      name: 'The sectors', from: last, to: last, sectors: [best.sector, worst.sector],
      title: `${best.sector} held up best, ${worst.sector} ${worst.middle < 0 ? 'fell furthest behind' : 'came last'}`,
      text: `The middle stock of ${best.sector} is at ${move(best.middle)} (${best.count} stocks), that of ${worst.sector} at ${move(worst.middle)} (${worst.count} stocks).`,
    });
  }
  steps.push(free(t ? headline(t, label, day.live) : `${end.up} of ${n} stocks are above yesterday’s close`));
  return steps;
}

/** The middle stock of every sector with at least three, best first. */
export function sectorMiddles(day: StageDay): Array<{ sector: string; count: number; middle: number }> {
  const by = new Map<string, number[]>();
  for (const s of day.stocks) if (s.sector) by.set(s.sector, [...(by.get(s.sector) ?? []), s.pct]);
  return Array.from(by, ([sector, moves]) => ({ sector, count: moves.length, middle: middleOf(moves)! })).filter((s) => s.count >= 3).sort((a, b) => b.middle - a.middle || (a.sector < b.sector ? -1 : 1));
}

/** The same for one stock: its own way through the day. */
export function stockStory(path: ReadonlyArray<number | null>, end: number, live: boolean, place: string | null, label: (k: number) => string): Step[] {
  const line = live ? [...path, end] : [...path.slice(0, -1), end];
  const last = line.length - 1;
  const t = turnOf(line);
  const side = path.every((v) => v !== null && v > 0) && end > 0 ? 'Above yesterday’s close all day' : path.every((v) => v !== null && v < 0) && end < 0 ? 'Below yesterday’s close all day' : null;
  const done: Step = {
    name: 'Your turn', from: last, to: last, free: true,
    title: side ? `${side}${place ? `, and ${place} ${live ? 'now' : 'at the end'}` : ''}` : t ? headline(t, label, live) : `It is at ${move(end)}`,
    text: 'Point at a candle to read it. Drag the strip under the chart to any moment. The grey band is the middle half of all stocks.',
  };
  if (!t || t.way === 'flat' || line.length < 3) return [done];
  const down = t.way === 'down';
  const steps: Step[] = [
    { name: 'The open', from: 0, to: 0, title: `It ${opened(t.start)}`, text: `Its first candle closed at ${move(t.start)} from yesterday’s close.` },
    { name: down ? 'The dip' : 'The climb', from: 0, to: t.at, title: `It ${down ? 'slid' : 'climbed'} until ${t.at === last && live ? 'now' : label(t.at)}`, text: `From ${move(t.start)} to ${move(t.peak)}.` },
  ];
  if (t.at < last) steps.push({ name: 'The finish', from: t.at, to: last, title: `It ${live ? 'is' : 'ended'} at ${move(t.end)}`, text: t.after === 'held' ? 'It stayed about there.' : `That is ${down ? 'above its lowest' : 'below its highest'} candle of the day.` });
  return [...steps, done];
}
