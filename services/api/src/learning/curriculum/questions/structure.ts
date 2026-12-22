import { num, round } from '../rng';
import type { ChartCandle, QuestionTemplate, Rng } from '../types';
import { keyOf, mcq, template, trueFalse } from './helpers';

/** Market structure (swings, BOS, CHoCH) and liquidity (pools, sweeps, naming). */

const LETTERS = ['A', 'B', 'C', 'D'];

/** Strict two-bar swing rule, as StartOva's structure engine uses it. */
export function isSwingHigh(highs: number[], i: number): boolean {
  if (i < 2 || i > highs.length - 3) return false;
  return highs[i] > highs[i - 1] && highs[i] > highs[i - 2] && highs[i] > highs[i + 1] && highs[i] > highs[i + 2];
}

function candleWithHigh(rng: Rng, h: number): ChartCandle {
  const l = round(h - rng.real(1.5, 3));
  const a = round(l + rng.real(0.2, 0.8) * (h - l));
  const b = round(l + rng.real(0.2, 0.8) * (h - l));
  return { o: a, c: b === a ? round(b + 0.1) : b, h, l };
}

function mirror(c: ChartCandle, pivot: number): ChartCandle {
  return { o: round(2 * pivot - c.o), c: round(2 * pivot - c.c), h: round(2 * pivot - c.l), l: round(2 * pivot - c.h) };
}

const confirmSwing = template({
  id: 'ms-confirm-swing',
  lessonId: 'market-structure',
  objectiveId: 'confirm-swing',
  format: 'chart-pick',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const lows = rng.next() < 0.5;
    for (;;) {
      // Nine bars. One confirmed swing high in the middle, a newer, higher high at
      // the end that cannot be confirmed yet, and a bar higher than only one neighbour.
      const base = 100;
      const highs = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(() => round(base + rng.real(0, 3)));
      const s = rng.int(2, 4);
      highs[s] = round(base + rng.real(5, 7));
      highs[8] = round(highs[s] + rng.real(0.5, 2)); // newest bar, highest of all
      highs[7] = round(base + rng.real(3, 4.5));
      const confirmed = highs.map((_, i) => isSwingHigh(highs, i));
      if (confirmed.filter(Boolean).length !== 1 || !confirmed[s]) continue;
      // A decoy: a local bump that fails the two-bar rule on one side.
      const decoyCandidates = [0, 1, 2, 3, 4, 5, 6].filter((i) => i !== s && Math.abs(i - s) >= 2);
      const decoy = rng.pick(decoyCandidates);
      const other = rng.pick([0, 1, 2, 3, 4, 5, 6, 7].filter((i) => i !== s && i !== decoy));
      let candles = highs.map((h) => candleWithHigh(rng, h));
      if (lows) candles = candles.map((c) => mirror(c, base));
      const picksIdx = rng.shuffle([s, 8, decoy, other]);
      const label = (i: number) => LETTERS[picksIdx.indexOf(i)];
      const word = lows ? 'swing low' : 'swing high';
      const series = candles.map((c) => (lows ? c.l : c.h));
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: `Using the two-bar rule from the lesson, which lettered candle is a confirmed ${word}?`,
          chart: {
            synthetic: true,
            caption: `Nine candles; the last one is the newest.`,
            candles,
            annotations: [],
            picks: picksIdx.map((index, k) => ({ index, label: LETTERS[k] })),
          },
          explanation: `Candle ${label(s)} has a ${lows ? 'lower low' : 'higher high'} than the two candles before it and the two after it. The newest candle (${label(8)}) cannot be confirmed yet because no candles exist after it.`,
          data: { series, lows, picks: picksIdx },
        },
        { text: label(s), explanation: 'Correct: two candles on each side confirm it.' },
        picksIdx
          .filter((i) => i !== s)
          .map((i) => ({
            text: label(i),
            explanation: i === 8 ? `Candle ${label(i)} is the most extreme, but it is the newest: the two candles after it do not exist yet.` : `Candle ${label(i)} is not more extreme than both pairs of neighbours.`,
          })),
        'chart-pick',
      );
    }
  },
  solve(q) {
    const { series, lows, picks } = q.data as { series: number[]; lows: boolean; picks: number[] };
    const highs = lows ? series.map((v) => -v) : series;
    const idx = picks.find((i) => isSwingHigh(highs, i));
    return idx === undefined ? '' : keyOf(q, LETTERS[picks.indexOf(idx)]);
  },
});

/** First candle after the swing whose CLOSE is beyond the level. */
export function firstCloseBeyond(closes: number[], level: number, up: boolean): number {
  return closes.findIndex((c) => (up ? c > level : c < level));
}

const identifyBos = template({
  id: 'ms-identify-bos',
  lessonId: 'market-structure',
  objectiveId: 'identify-bos',
  format: 'chart-pick',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const up = rng.next() < 0.5;
    const level = 100;
    // Pre-break candles below the swing high, then a wick-only poke, then the break.
    const candles: ChartCandle[] = [];
    let p = level - 6;
    const push = (o: number, c: number, h: number, l: number) => candles.push({ o: round(o), c: round(c), h: round(h), l: round(l) });
    for (let i = 0; i < 3; i++) {
      const c = p + rng.real(0.5, 1.5);
      push(p, c, c + 0.5, p - 0.5);
      p = c;
    }
    const wickIdx = candles.length;
    // The wick crosses the level, the close stays below it.
    const wc = round(level - rng.real(0.5, 1.5));
    push(p, wc, level + rng.real(0.5, 1.5), Math.min(p, wc) - 0.4);
    p = wc;
    if (difficulty >= 2) {
      const c = round(level - rng.real(1, 2));
      push(p, c, Math.max(p, c) + 0.3, Math.min(p, c) - 0.5);
      p = c;
    }
    const breakIdx = candles.length;
    const bc = round(level + rng.real(0.8, 2.5));
    push(p, bc, bc + 0.4, p - 0.3);
    p = bc;
    const afterIdx = candles.length;
    for (let i = 0; i < 2; i++) {
      const c = p + rng.real(0.5, 1.5);
      push(p, c, c + 0.4, p - 0.3);
      p = c;
    }
    // Leading context: the swing high itself, drawn as a level.
    let shown = candles;
    if (!up) shown = candles.map((c) => mirror(c, level));
    const picksIdx = rng.shuffle([wickIdx, breakIdx, afterIdx, 1]);
    const label = (i: number) => LETTERS[picksIdx.indexOf(i)];
    const closes = shown.map((c) => c.c);
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `The line marks the most recent confirmed swing ${up ? 'high in an uptrend' : 'low in a downtrend'}. Which lettered candle is the break of structure?`,
        chart: {
          synthetic: true,
          caption: 'Candles after a confirmed swing point.',
          candles: shown,
          annotations: [{ kind: 'level', price: level, label: up ? 'Swing high' : 'Swing low', tone: up ? 'resistance' : 'support' }],
          picks: picksIdx.map((index, k) => ({ index, label: LETTERS[k] })),
        },
        explanation: `A break of structure is the first candle that closes ${up ? 'above' : 'below'} the swing level: candle ${label(breakIdx)}.`,
        data: { closes, level, up, picks: picksIdx },
      },
      { text: label(breakIdx), explanation: 'Correct: the first close beyond the swing.' },
      picksIdx
        .filter((i) => i !== breakIdx)
        .map((i) => ({
          text: label(i),
          explanation:
            i === wickIdx
              ? `Candle ${label(i)} only crossed the level with its wick and closed back; a break needs a close beyond.`
              : i === afterIdx
                ? `Candle ${label(i)} closed beyond the level, but a candle before it already had: the break is the first close beyond.`
                : `Candle ${label(i)} closed well ${up ? 'below' : 'above'} the level.`,
        })),
      'chart-pick',
    );
  },
  solve(q) {
    const { closes, level, up, picks } = q.data as { closes: number[]; level: number; up: boolean; picks: number[] };
    const i = firstCloseBeyond(closes, level, up);
    return picks.includes(i) ? keyOf(q, LETTERS[picks.indexOf(i)]) : '';
  },
});

type Break = 'Break of structure (BOS)' | 'Change of character (CHoCH)' | 'Neither: no close beyond a swing';

export function classifyBreak(trend: 'up' | 'down', swingHigh: number, swingLow: number, close: number): Break {
  if (trend === 'up') {
    if (close > swingHigh) return 'Break of structure (BOS)';
    if (close < swingLow) return 'Change of character (CHoCH)';
  } else {
    if (close < swingLow) return 'Break of structure (BOS)';
    if (close > swingHigh) return 'Change of character (CHoCH)';
  }
  return 'Neither: no close beyond a swing';
}

const bosVsChoch = template({
  id: 'ms-bos-vs-choch',
  lessonId: 'market-structure',
  objectiveId: 'identify-choch',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const trend = rng.pick(['up', 'down'] as const);
    const swingLow = rng.int(300, 2500);
    const swingHigh = round(swingLow + rng.real(15, 40));
    const want = rng.pick<Break>(difficulty === 1 ? ['Break of structure (BOS)', 'Change of character (CHoCH)'] : ['Break of structure (BOS)', 'Change of character (CHoCH)', 'Neither: no close beyond a swing']);
    let close: number;
    let wick: number;
    const aboveHigh = round(swingHigh + rng.real(1, 5));
    const belowLow = round(swingLow - rng.real(1, 5));
    if (want === 'Neither: no close beyond a swing') {
      close = round(swingLow + rng.real(3, swingHigh - swingLow - 3));
      // Difficulty 3: the wick crosses a swing but the close does not.
      const pokeUp = rng.next() < 0.5;
      wick = difficulty === 3 ? (pokeUp ? round(swingHigh + rng.real(0.5, 3)) : round(swingLow - rng.real(0.5, 3))) : close;
    } else {
      const upward = (want === 'Break of structure (BOS)') === (trend === 'up');
      close = upward ? aboveHigh : belowLow;
      wick = close;
    }
    const trendText = trend === 'up' ? 'an uptrend (higher highs and higher lows)' : 'a downtrend (lower highs and lower lows)';
    const lastText = trend === 'up' ? `last swing high ${num(swingHigh)}, last higher low ${num(swingLow)}` : `last lower high ${num(swingHigh)}, last swing low ${num(swingLow)}`;
    const wickText = wick !== close ? ` Its ${wick > close ? 'high' : 'low'} reached ${num(wick)}.` : '';
    const answer = classifyBreak(trend, swingHigh, swingLow, close);
    const all: Break[] = ['Break of structure (BOS)', 'Change of character (CHoCH)', 'Neither: no close beyond a swing'];
    const why: Record<Break, string> = {
      'Break of structure (BOS)': `a close beyond the last swing in the direction of the trend`,
      'Change of character (CHoCH)': 'the first close beyond a swing against the trend',
      'Neither: no close beyond a swing': 'no close beyond either swing; wicks do not count',
    };
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `The market is in ${trendText}: ${lastText}. A new candle closes at ${num(close)}.${wickText} How is that candle described?`,
        explanation: `${answer.split(' (')[0].split(':')[0]}: ${why[answer]}.`,
        data: { trend, swingHigh, swingLow, close },
      },
      { text: answer, explanation: `Correct: ${why[answer]}.` },
      all.filter((b) => b !== answer).map((b) => ({ text: b, explanation: `That needs ${why[b]}.` })),
    );
  },
  solve(q) {
    const { trend, swingHigh, swingLow, close } = q.data as { trend: 'up' | 'down'; swingHigh: number; swingLow: number; close: number };
    return keyOf(q, classifyBreak(trend, swingHigh, swingLow, close));
  },
});

// ------------------------------------------------------------------ liquidity

const locateLiquidity = template({
  id: 'lq-locate',
  lessonId: 'liquidity',
  objectiveId: 'locate-liquidity',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const lo = rng.int(300, 2500);
    const hi = round(lo + rng.real(20, 60));
    const h1 = round(hi - rng.real(0, 0.6));
    const h2 = round(hi - rng.real(0, 0.6));
    const l1 = round(lo + rng.real(0, 0.6));
    const l2 = round(lo + rng.real(0, 0.6));
    const askBuy = rng.next() < 0.5;
    const top = Math.max(h1, h2);
    const bottom = Math.min(l1, l2);
    const mid = round((top + bottom) / 2);
    const above = `Just above ${num(top)}, beyond the equal highs`;
    const below = `Just below ${num(bottom)}, beyond the equal lows`;
    const middle = `Around ${num(mid)}, the middle of the range`;
    const inside = askBuy ? `Just below ${num(top)}, under the equal highs` : `Just above ${num(bottom)}, over the equal lows`;
    const answer = askBuy ? above : below;
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `Price has made equal highs at ${num(h1)} and ${num(h2)}, and equal lows at ${num(l1)} and ${num(l2)}. Where is ${askBuy ? 'buy-side' : 'sell-side'} liquidity most likely resting?`,
        explanation: askBuy
          ? 'Buy-side liquidity is the resting buy orders (stops on short positions and breakout entries) just above obvious highs.'
          : 'Sell-side liquidity is the resting sell orders (stops on long positions) just below obvious lows.',
        data: { top, bottom, askBuy },
      },
      { text: answer, explanation: 'Correct.' },
      [
        { text: askBuy ? below : above, explanation: `That is where ${askBuy ? 'sell-side' : 'buy-side'} liquidity rests; the names are easy to swap.` },
        { text: middle, explanation: 'Resting stop orders gather beyond obvious highs and lows, not in the middle of a range.' },
        ...(difficulty >= 2 ? [{ text: inside, explanation: 'Stops are placed beyond the level, so the pool sits on the far side of it.' }] : []),
      ],
    );
  },
  solve(q) {
    const { top, bottom, askBuy } = q.data as { top: number; bottom: number; askBuy: boolean };
    return keyOf(q, askBuy ? `Just above ${num(top)}, beyond the equal highs` : `Just below ${num(bottom)}, beyond the equal lows`);
  },
});

type SweepKind = 'Sweep: traded beyond and closed back' | 'Break: closed beyond and stayed' | 'Neither: the pool was not reached';

export function sweepOrBreak(above: boolean, level: number, extreme: number, close: number, nextClose: number): SweepKind {
  const reached = above ? extreme > level : extreme < level;
  if (!reached) return 'Neither: the pool was not reached';
  const closedBeyond = above ? close > level : close < level;
  const held = above ? nextClose > level : nextClose < level;
  // The generators never produce a close beyond that fails on the next candle,
  // so "closed beyond and held" versus "closed back" covers every scenario.
  return closedBeyond && held ? 'Break: closed beyond and stayed' : 'Sweep: traded beyond and closed back';
}

const sweepVsBreak = template({
  id: 'lq-sweep-vs-break',
  lessonId: 'liquidity',
  objectiveId: 'sweep-vs-break',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const above = rng.next() < 0.5;
    const level = rng.int(300, 2500);
    const kind = rng.pick<SweepKind>(difficulty === 1 ? ['Sweep: traded beyond and closed back', 'Break: closed beyond and stayed'] : ['Sweep: traded beyond and closed back', 'Break: closed beyond and stayed', 'Neither: the pool was not reached']);
    const s = above ? 1 : -1;
    let extreme: number;
    let close: number;
    let nextClose: number;
    if (kind === 'Sweep: traded beyond and closed back') {
      extreme = round(level + s * rng.real(0.5, 3));
      close = round(level - s * rng.real(0.5, 3));
      nextClose = round(close - s * rng.real(0.5, 3));
    } else if (kind === 'Break: closed beyond and stayed') {
      extreme = round(level + s * rng.real(2, 5));
      close = round(level + s * rng.real(0.5, 1.8));
      nextClose = round(close + s * rng.real(0.5, 3));
    } else {
      extreme = round(level - s * rng.real(0.3, 1.5));
      close = round(level - s * rng.real(2, 4));
      nextClose = round(close - s * rng.real(0.5, 2));
    }
    const pool = above ? `equal highs at ${num(level)} (buy-side liquidity)` : `equal lows at ${num(level)} (sell-side liquidity)`;
    const answer = sweepOrBreak(above, level, extreme, close, nextClose);
    const all: SweepKind[] = ['Sweep: traded beyond and closed back', 'Break: closed beyond and stayed', 'Neither: the pool was not reached'];
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `There are ${pool}. A candle's ${above ? 'high' : 'low'} reaches ${num(extreme)} and it closes at ${num(close)}. The next candle closes at ${num(nextClose)}. How is this described?`,
        explanation:
          answer === 'Neither: the pool was not reached'
            ? `Price never traded ${above ? 'above' : 'below'} ${num(level)}, so the pool was not reached.`
            : `The wick went beyond ${num(level)}; the close ${answer.startsWith('Sweep') ? 'came back, so the orders were taken and price was rejected' : 'stayed beyond, and the next close held there'}.`,
        data: { above, level, extreme, close, nextClose },
      },
      { text: answer, explanation: 'Correct: the close tells a sweep from a break.' },
      all.filter((k) => k !== answer).map((k) => ({ text: k, explanation: k.startsWith('Neither') ? `The ${above ? 'high' : 'low'} did trade beyond ${num(level)}.` : `The wick is the same in both cases; look at where the candle closed relative to ${num(level)}.` })),
    );
  },
  solve(q) {
    const { above, level, extreme, close, nextClose } = q.data as { above: boolean; level: number; extreme: number; close: number; nextClose: number };
    return keyOf(q, sweepOrBreak(above, level, extreme, close, nextClose));
  },
});

const nameLiquidity = template({
  id: 'lq-name-tf',
  lessonId: 'liquidity',
  objectiveId: 'name-liquidity',
  format: 'true-false',
  difficulties: [1, 2],
  generate(rng, difficulty) {
    const where = rng.pick(['above equal highs', 'below equal lows'] as const);
    const name = rng.pick(['buy-side', 'sell-side'] as const);
    const orders = where === 'above equal highs' ? 'buy orders' : 'sell orders';
    const isTrue = (where === 'above equal highs') === (name === 'buy-side');
    return trueFalse(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `True or false: the resting ${orders} ${where} are called ${name} liquidity.`,
        explanation: 'Resting buy orders above highs are buy-side liquidity; resting sell orders below lows are sell-side liquidity.',
        data: { where, name },
      },
      isTrue,
      'Buy-side liquidity is the resting buy orders above highs; sell-side liquidity is the resting sell orders below lows.',
    );
  },
  solve(q) {
    const { where, name } = q.data as { where: string; name: string };
    return (where === 'above equal highs') === (name === 'buy-side') ? 'true' : 'false';
  },
});

type Taken = 'Buy-side liquidity' | 'Sell-side liquidity' | 'No liquidity pool was reached';

const whichLiquidity = template({
  id: 'lq-which-taken',
  lessonId: 'liquidity',
  objectiveId: 'name-liquidity',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const lo = rng.int(300, 2500);
    const hi = round(lo + rng.real(20, 60));
    const want = rng.pick<Taken>(difficulty === 1 ? ['Buy-side liquidity', 'Sell-side liquidity'] : ['Buy-side liquidity', 'Sell-side liquidity', 'No liquidity pool was reached']);
    const extremeHigh = want === 'Buy-side liquidity' ? round(hi + rng.real(0.5, 3)) : round(hi - rng.real(2, 6));
    const extremeLow = want === 'Sell-side liquidity' ? round(lo - rng.real(0.5, 3)) : round(lo + rng.real(2, 6));
    const answer: Taken = extremeHigh > hi ? 'Buy-side liquidity' : extremeLow < lo ? 'Sell-side liquidity' : 'No liquidity pool was reached';
    const all: Taken[] = ['Buy-side liquidity', 'Sell-side liquidity', 'No liquidity pool was reached'];
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `A range has equal highs at ${num(hi)} and equal lows at ${num(lo)}. Today’s session traded between ${num(extremeLow)} and ${num(extremeHigh)}. Which liquidity, if any, did price reach?`,
        explanation:
          answer === 'Buy-side liquidity'
            ? `Price traded above the equal highs (${num(hi)}), where resting buy orders sit: buy-side liquidity.`
            : answer === 'Sell-side liquidity'
              ? `Price traded below the equal lows (${num(lo)}), where resting sell orders sit: sell-side liquidity.`
              : 'Price stayed inside the range, so neither pool beyond the highs nor beyond the lows was reached.',
        data: { hi, lo, extremeHigh, extremeLow },
      },
      { text: answer, explanation: 'Correct.' },
      all.filter((x) => x !== answer).map((x) => ({
        text: x,
        explanation: x === 'Buy-side liquidity' ? 'Buy-side liquidity rests above the highs; price did not trade above them.' : x === 'Sell-side liquidity' ? 'Sell-side liquidity rests below the lows; price did not trade below them.' : 'Price did trade beyond one side of the range.',
      })),
    );
  },
  solve(q) {
    const { hi, lo, extremeHigh, extremeLow } = q.data as { hi: number; lo: number; extremeHigh: number; extremeLow: number };
    return keyOf(q, extremeHigh > hi ? 'Buy-side liquidity' : extremeLow < lo ? 'Sell-side liquidity' : 'No liquidity pool was reached');
  },
});

export const STRUCTURE_TEMPLATES: QuestionTemplate[] = [confirmSwing, identifyBos, bosVsChoch, locateLiquidity, sweepVsBreak, nameLiquidity, whichLiquidity];
