import { swings } from './bars';
import { dayName, daysOf, hasIndianHours, indianDay, indianMinute, NEEDS_SHORT_BARS, nothing, pens, percent, plural, price, type Finder } from './kit';
import type { StudyId } from './catalogue';

/** The Indian market day. Every time comes from the bars of the exchange, never from the clock of the computer. */

const ONE_DAY = 'This needs the day before as well, and the chart holds only one day.';
/** Why there is no 9:15 on this chart. */
const noOpen = (venue: string | null | undefined) => (venue && !['NSE', 'BSE'].includes(venue.toUpperCase()) ? 'This market has other hours than the Indian stock exchanges, so it has no opening at 9:15.' : 'The newest day on this chart does not begin at 9:15, so I cannot tell its opening from the bars.');
const OPEN = 9 * 60 + 15;
const CLOSE = 15 * 60 + 30;

/** Today is the newest day on the chart; it is only called today when it is. */
const when = (date: Date, now: Date) => (indianDay(date) === indianDay(now) ? 'today' : dayName(date));
const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

const previousDay: Finder = ({ candles, lastPrice, venue }) => {
  const days = daysOf(candles, venue);
  if (!days) return nothing(NEEDS_SHORT_BARS, 'One bar is a day or more');
  const y = days.at(-2), t = days.at(-1)!;
  if (!y) return nothing(ONE_DAY, 'One day on the chart');
  const now = lastPrice ?? t.close, pen = pens('previous-day', candles);
  return {
    drawings: [pen.zone(y.from, y.to, y.high, y.low, dayName(y.date)), pen.level(y.high, t.from, `PDH ${price(y.high)}`, 'bearish'), pen.level(y.low, t.from, `PDL ${price(y.low)}`, 'bullish')],
    say: `The day before, ${dayName(y.date)}: high ${price(y.high)}, low ${price(y.low)}. The last price is ${now > y.high ? 'above its high' : now < y.low ? 'below its low' : 'inside its range'}.`,
    steps: [`Read ${plural(y.to - y.from + 1, 'bar')} of ${dayName(y.date)}`],
  };
};

const cpr: Finder = ({ candles, venue }) => {
  const days = daysOf(candles, venue);
  if (!days) return nothing(NEEDS_SHORT_BARS, 'One bar is a day or more');
  const y = days.at(-2), t = days.at(-1)!;
  if (!y) return nothing(ONE_DAY, 'One day on the chart');
  const pivot = (y.high + y.low + y.close) / 3, middle = (y.high + y.low) / 2, other = 2 * pivot - middle, pen = pens('cpr', candles);
  return {
    drawings: [pen.zone(t.from, null, Math.max(middle, other), Math.min(middle, other), 'CPR'), pen.level(pivot, t.from, `Pivot ${price(pivot)}`)],
    say: `From the high, low and close of ${dayName(y.date)}. The pivot is ${price(pivot)} and the range is ${price(Math.abs(other - middle))} wide.`,
    steps: ['Pivot = (high + low + close) / 3; the sides are the middle of the day and its mirror'],
  };
};

const openingRange: Finder = ({ candles, venue, now }) => {
  const days = daysOf(candles, venue), t = days?.at(-1);
  if (!days || !t) return nothing(NEEDS_SHORT_BARS, 'One bar is a day or more');
  if (!hasIndianHours(venue, t)) return nothing(noOpen(venue), 'The day does not begin at 9:15');
  const bars = candles.slice(t.from, t.to + 1).filter((c) => indianMinute(c.timestamp) < OPEN + 30), end = t.from + bars.length - 1;
  const next = candles[end + 1];
  const length = candles[t.from + 1] ? indianMinute(candles[t.from + 1]!.timestamp) - indianMinute(t.date) : 60;
  if (length > 30) return nothing('The first 30 minutes need bars of 30 minutes or less. Choose 5m or 15m and ask me again.', `Bars of ${length} minutes`);
  const high = Math.max(...bars.map((c) => c.high)), low = Math.min(...bars.map((c) => c.low)), pen = pens('opening-range', candles);
  return {
    drawings: [pen.zone(t.from, end, high, low, undefined), pen.level(high, end, `Opening high ${price(high)}`, 'bearish'), pen.level(low, end, `Opening low ${price(low)}`, 'bullish')],
    say: `${cap(when(t.date, now))}, 9:15 to 9:45 traded between ${price(low)} and ${price(high)}.${next ? '' : ' The half hour is still running.'}`,
    steps: [`Read ${plural(bars.length, 'bar')} from 9:15, the time the exchange opens`],
    closer: { from: Math.max(0, t.from - 20), to: candles.length - 1 },
  };
};

/** A gap smaller than this part of the price is an ordinary open. */
const SMALL_GAP = 0.0005;

function openingGap(id: 'opening-gap' | 'opening-gap-filled'): Finder {
  return ({ candles, venue, now }) => {
    const days = daysOf(candles, venue), t = days?.at(-1), y = days?.at(-2);
    if (!days || !t) return nothing(NEEDS_SHORT_BARS, 'One bar is a day or more');
    if (!hasIndianHours(venue, t)) return nothing(noOpen(venue), 'The day does not begin at 9:15');
    if (!y) return nothing(ONE_DAY, 'One day on the chart');
    const size = t.open - y.close, up = size > 0, day = when(t.date, now), looked = `Close of ${dayName(y.date)} ${price(y.close)}, open ${price(t.open)}`;
    if (Math.abs(size) < y.close * SMALL_GAP) return nothing(`${cap(day)} opened at ${price(t.open)}, almost exactly at the close before it. There was no gap.`, looked);
    const filled = candles.findIndex((c, i) => i >= t.from && (up ? c.low <= y.close : c.high >= y.close));
    const pen = pens(id, candles), direction = up ? 'bullish' : 'bearish', closer = { from: Math.max(0, t.from - 20), to: candles.length - 1 };
    const zone = pen.zone(y.to, id === 'opening-gap-filled' && filled >= 0 ? filled : null, Math.max(t.open, y.close), Math.min(t.open, y.close), 'Gap', direction);
    if (id === 'opening-gap') {
      return {
        drawings: [zone, pen.note([t.from, t.open], up ? 'above' : 'below', percent((100 * size) / y.close), direction)],
        say: `${cap(day)} opened at ${price(t.open)}, ${price(Math.abs(size))} ${up ? 'above' : 'below'} the close before it.`, steps: [looked], closer,
      };
    }
    const minutes = filled < 0 ? 0 : Math.round((candles[filled]!.timestamp.getTime() - t.date.getTime()) / 60_000);
    return {
      drawings: [zone, ...(filled < 0 ? [] : [pen.note([filled, y.close], up ? 'below' : 'above', 'Filled')])],
      say: filled < 0 ? `Not yet. Price has not come back to the close before it, ${price(y.close)}.` : `Yes, ${minutes ? `in the bar that began ${minutes} minutes after the open` : 'in the first bar'}.`,
      steps: [looked], closer,
    };
  };
}

const dayParts: Finder = ({ candles, venue, now }) => {
  const days = daysOf(candles, venue), t = days?.at(-1);
  if (!days || !t) return nothing(NEEDS_SHORT_BARS, 'One bar is a day or more');
  if (!hasIndianHours(venue, t)) return nothing(noOpen(venue), 'The day does not begin at 9:15');
  const pen = pens('day-parts', candles);
  const part = (name: string, from: number, to: number) => {
    const bars = candles.slice(t.from, t.to + 1).flatMap((c, i) => { const m = indianMinute(c.timestamp); return m >= from && m < to ? [{ c, i: t.from + i }] : []; });
    if (!bars.length) return null;
    const high = Math.max(...bars.map((b) => b.c.high)), low = Math.min(...bars.map((b) => b.c.low));
    return { name, size: high - low, zone: pen.zone(bars[0]!.i, bars.at(-1)!.i, high, low, name) };
  };
  const parts = [part('First hour', OPEN, OPEN + 60), part('Middle', OPEN + 60, CLOSE - 60), part('Last hour', CLOSE - 60, CLOSE)].filter((p) => p !== null);
  const [first, last] = [parts[0]!, parts.find((p) => p.name === 'Last hour')];
  return {
    drawings: parts.map((p) => p.zone),
    say: `${cap(when(t.date, now))}: the first hour covered ${price(first.size)}. ${last ? `The last hour covered ${price(last.size)}.` : 'The last hour has not begun.'}`,
    steps: ['Split at 10:15 and 14:30, Indian time'],
    closer: { from: Math.max(0, t.from - 5), to: candles.length - 1 },
  };
};

const dailyLevel: Finder = ({ candles, venue }) => {
  const days = daysOf(candles, venue);
  if (!days) return nothing('This chart already shows whole days. Choose a shorter candle time to see a daily level inside the day.', 'One bar is a day or more');
  const past = days.slice(0, -1);
  if (!past.length) return nothing(ONE_DAY, 'One day on the chart');
  const top = past.reduce((a, b) => (b.high > a.high ? b : a)), pen = pens('daily-level', candles);
  const near = swings(candles, 5).findLast((s) => s.kind === 'high');
  return {
    drawings: [pen.level(top.high, top.from, `Daily high ${price(top.high)}`, 'neutral', true), ...(near ? [pen.level(near.price, near.index, `Latest swing high ${price(near.price)}`, 'bearish')] : [])],
    say: `The highest daily high of ${plural(past.length, 'day')} is ${price(top.high)}, from ${dayName(top.date)}.${near ? ` The latest swing high on this candle time is ${price(Math.abs(top.high - near.price))} ${near.price <= top.high ? 'below' : 'above'} it.` : ''}`,
    steps: [`Put the bars together into ${plural(past.length, 'finished day')}`],
  };
};

const expiry: Finder = ({ candles, facts }) => {
  const at = facts?.expiry;
  if (!at) return nothing('I have no expiry date for this chart. The date comes from the contract itself, and I never guess it from the weekday.', 'No contract with a date');
  const day = indianDay(at), from = candles.findIndex((c) => indianDay(c.timestamp) === day);
  if (from < 0) return nothing(`The next expiry is ${dayName(at)}, by the contracts of the exchange. That day is not on this chart, so I have not marked anything.`, 'Read the date from the option chain');
  const to = candles.findLastIndex((c) => indianDay(c.timestamp) === day), bars = candles.slice(from, to + 1), pen = pens('expiry', candles);
  return {
    drawings: [pen.mark(from, 'Expiry day'), ...(to > from ? [pen.zone(from, to, Math.max(...bars.map((c) => c.high)), Math.min(...bars.map((c) => c.low)), undefined)] : [])],
    say: `${dayName(at)} is the expiry day, by the contracts of the exchange.`,
    steps: ['Read the date from the option chain'],
  };
};

const openInterest: Finder = ({ candles, facts }) => {
  const all = facts?.strikes ?? [];
  const calls = all.reduce((a, b) => (b.calls > (a?.calls ?? 0) ? b : a), null as (typeof all)[number] | null), puts = all.reduce((a, b) => (b.puts > (a?.puts ?? 0) ? b : a), null as (typeof all)[number] | null);
  if (!calls || !puts) return nothing('I have no open interest for this chart. Only stocks and indices with options have it.', 'No option chain');
  const pen = pens('open-interest', candles), from = Math.max(0, candles.length - 60);
  return {
    // One line for one strike: two would lie on each other, and one name would be hidden.
    drawings: calls.strike === puts.strike ? [pen.level(calls.strike, from, `Most call and put OI ${price(calls.strike)}`)] : [pen.level(calls.strike, from, `Most call OI ${price(calls.strike)}`, 'bearish'), pen.level(puts.strike, from, `Most put OI ${price(puts.strike)}`, 'bullish')],
    say: `The most call contracts are open at ${price(calls.strike)} and the most put contracts at ${price(puts.strike)}, for the nearest expiry. This shows positions, not where price will go.`,
    steps: [`Read ${plural(all.length, 'strike')} of the option chain`],
  };
};

/** More headlines than this cannot be read on a chart. */
const MOST_NEWS = 3;

const news: Finder = ({ candles, facts }) => {
  const first = candles[0]?.timestamp.getTime(), last = candles.at(-1)?.timestamp.getTime();
  if (first === undefined || last === undefined) return nothing('There are no bars to put news on.', 'No bars');
  const length = candles.length > 1 ? last - candles.at(-2)!.timestamp.getTime() : 86_400_000;
  const here = (facts?.news ?? []).filter((n) => n.at.getTime() >= first && n.at.getTime() < last + length).sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, MOST_NEWS);
  if (!here.length) return nothing('I have no headline from the time of these bars.', `${plural(facts?.news?.length ?? 0, 'headline')} known, none in this time`);
  const pen = pens('news', candles), time = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
  return {
    drawings: here.map((n) => pen.mark(candles.findLastIndex((c) => c.timestamp.getTime() <= n.at.getTime()), `${n.title.length > 30 ? `${n.title.slice(0, 29)}…` : n.title}, ${time.format(n.at)}`)),
    say: `${here.map((n) => `${dayName(n.at)}, ${time.format(n.at)}: ${n.title}`).join('. ')}. ${here.length === 1 ? 'The line marks' : 'The lines mark'} when the news came out. Two things at the same time does not mean one caused the other.`,
    steps: [`Marked ${plural(here.length, 'headline')} at the bar of its time`],
  };
};

const circuit: Finder = () => nothing('The circuit limits of a stock come from the exchange for each day. Our price source does not send them, so I draw none.', 'No limits in the data');

export const DAY_FINDERS = {
  'previous-day': previousDay,
  cpr,
  'opening-range': openingRange,
  'opening-gap': openingGap('opening-gap'),
  'opening-gap-filled': openingGap('opening-gap-filled'),
  'day-parts': dayParts,
  'daily-level': dailyLevel,
  expiry,
  'open-interest': openInterest,
  news,
  circuit,
} satisfies Partial<Record<StudyId, Finder>>;
