import { num, round } from '../rng';
import type { ChartCandle, QuestionTemplate, Rng } from '../types';
import { keyOf, mcq, numeric, ordering, template, trueFalse } from './helpers';

/** Smart Money Concepts, order blocks and fair value gaps. */

const LETTERS = ['A', 'B', 'C', 'D'];

// ------------------------------------------------------------------ framework

const STEP_WORDING = [
  ['Liquidity is taken: price sweeps a prior high or low', 'A pool of resting orders is swept beyond an obvious high or low'],
  ['Displacement: large candles move away quickly', 'One or more unusually large candles move price away fast'],
  ['Structure breaks, often leaving a fair value gap', 'A close beyond the last swing breaks structure, often leaving a gap'],
  ['Price returns into the order block or the gap', 'Price later comes back into the order block or fair value gap'],
];

const smcOrder = template({
  id: 'smc-order',
  lessonId: 'smc-framework',
  objectiveId: 'smc-order',
  format: 'ordering',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const variant = STEP_WORDING.map(() => rng.int(0, 1));
    const steps = STEP_WORDING.map((w, i) => w[variant[i]]);
    return ordering(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: 'Put these steps in the order the Smart Money Concepts framework usually describes them.',
        explanation: 'The usual sequence is: liquidity taken, displacement, a structure break (often with a fair value gap), then a return into the order block or gap. It is a description of price, not a forecast.',
        data: { variant },
      },
      steps,
    );
  },
  solve(q) {
    // Rebuild the expected order from the wording variant, then find each step's key.
    const { variant } = q.data as { variant: number[] };
    return STEP_WORDING.map((w, i) => q.ordering?.find((o) => o.text === w[variant[i]])?.key ?? '');
  },
});

const SMC_STEPS = ['Liquidity taken (a sweep)', 'Displacement', 'Structure break, often leaving a fair value gap', 'Return into the order block or gap'];

function stepStory(step: number, bullish: boolean, level: number, rng: { real(a: number, b: number, dp?: number): number }): string {
  const lowHigh = bullish ? 'low' : 'high';
  switch (step) {
    case 0:
      return `price traded ${bullish ? 'below' : 'above'} the equal ${lowHigh}s at ${num(level)} and closed back ${bullish ? 'above' : 'below'} them`;
    case 1:
      return `three large ${bullish ? 'up' : 'down'} candles followed, each body about ${num(rng.real(1.6, 2.4, 1), 1)} ATR`;
    default:
      return `a candle closed ${bullish ? 'above the last swing high' : 'below the last swing low'}, leaving a gap between candle 1 and candle 3`;
  }
}

const smcNextStep = template({
  id: 'smc-next-step',
  lessonId: 'smc-framework',
  objectiveId: 'smc-order',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const done = difficulty === 1 ? rng.int(2, 3) : rng.int(1, 3); // steps already seen
    const bullish = rng.next() < 0.5;
    const level = rng.real(300, 2500, 2);
    const story = Array.from({ length: done }, (_, i) => stepStory(i, bullish, level, rng)).join('; then ');
    const answer = SMC_STEPS[done];
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: 'In the Smart Money Concepts sequence, which step does the framework usually describe next?',
        scenario: `So far: ${story}.`,
        explanation: `The usual order is ${SMC_STEPS.join(', then ').toLowerCase()}. ${done} step${done > 1 ? 's have' : ' has'} happened, so the next is: ${answer.toLowerCase()}. This describes a common sequence; it is not a forecast.`,
        data: { done },
      },
      { text: answer, explanation: 'Correct.' },
      SMC_STEPS.filter((s) => s !== answer).map((s) => ({ text: s, explanation: SMC_STEPS.indexOf(s) < done ? 'That step has already happened in this description.' : 'That step usually comes later in the sequence.' })),
    );
  },
  solve(q) {
    return keyOf(q, SMC_STEPS[(q.data as { done: number }).done]);
  },
});

interface BodyFacts {
  label: string;
  body: number;
  range: number;
}

export function displacementLabel(candles: BodyFacts[], atr: number): string | null {
  const hits = candles.filter((c) => c.body >= 1.5 * atr);
  return hits.length === 1 ? hits[0].label : null;
}

const displacement = template({
  id: 'smc-displacement',
  lessonId: 'smc-framework',
  objectiveId: 'identify-displacement',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const atr = rng.real(8, 40, 1);
      const labels = ['Candle A', 'Candle B', 'Candle C', 'Candle D'];
      const target = rng.int(0, 3);
      const trap = (target + rng.int(1, 3)) % 4;
      const candles: BodyFacts[] = labels.map((label, i) => {
        if (i === target) {
          const body = round(atr * rng.real(difficulty === 3 ? 1.5 : 1.7, 2.6));
          return { label, body, range: round(body + rng.real(0.5, 4)) };
        }
        const body = round(atr * rng.real(0.3, difficulty === 3 ? 1.45 : 1.1));
        // The trap has a huge range made of wicks, but its body is under 1.5 ATR.
        const range = i === trap ? round(atr * rng.real(2.2, 3.2)) : round(body + atr * rng.real(0.1, 0.6));
        return { label, body, range: Math.max(range, body) };
      });
      const answer = displacementLabel(candles, atr);
      if (!answer) continue;
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'Using the lesson’s measure (body at least 1.5 ATR), which candle counts as displacement?',
          scenario: `ATR(14) = ${num(atr, 1)}. ` + candles.map((c) => `${c.label}: body ${num(c.body)}, range ${num(c.range)}`).join('. ') + '.',
          explanation: `1.5 × ${num(atr, 1)} = ${num(1.5 * atr)}. Only ${answer} has a body at least that large. The range includes wicks and is not the measure.`,
          data: { candles, atr },
        },
        { text: answer, explanation: 'Correct: its body is at least 1.5 ATR.' },
        candles
          .filter((c) => c.label !== answer)
          .map((c) => ({
            text: c.label,
            explanation: c.range >= 1.5 * atr ? `${c.label} has a large range, but most of it is wick; its body (${num(c.body)}) is under 1.5 ATR.` : `${c.label}’s body (${num(c.body)}) is under 1.5 ATR (${num(1.5 * atr)}).`,
          })),
      );
    }
  },
  solve(q) {
    const { candles, atr } = q.data as { candles: BodyFacts[]; atr: number };
    return keyOf(q, displacementLabel(candles, atr) ?? '');
  },
});

const SMC_STATEMENTS: Array<{ s: string; t: boolean; why: string }> = [
  { s: 'Smart Money Concepts proves what institutions did on a chart.', t: false, why: 'It is a vocabulary for describing price in terms of where large orders are assumed to sit, not proof.' },
  { s: 'The SMC sequence describes price; it does not guarantee what happens next.', t: true, why: 'The framework is a way of reading a chart, and StartOva never presents it as a forecast.' },
  { s: 'Any large candle counts as displacement, whatever recent movement looked like.', t: false, why: 'Displacement is large compared with recent movement, which is why it is measured against ATR.' },
  { s: 'SMC is a way of reading a chart rather than a forecast.', t: true, why: 'That is how the lesson frames it.' },
  { s: 'When liquidity is swept and structure breaks, the return to the order block always holds.', t: false, why: 'Nothing in the framework is a guarantee; it describes a common sequence.' },
];

const smcLimits = template({
  id: 'smc-limits-tf',
  lessonId: 'smc-framework',
  objectiveId: 'smc-limits',
  format: 'true-false',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const item = rng.pick(SMC_STATEMENTS);
    return trueFalse({ templateId: this.id, objectiveId: this.objectiveId, difficulty, prompt: `True or false: ${item.s}`, explanation: item.why, data: { s: item.s } }, item.t, item.why);
  },
  solve(q) {
    return SMC_STATEMENTS.find((x) => x.s === (q.data as { s: string }).s)!.t ? 'true' : 'false';
  },
});

// --------------------------------------------------------------- order blocks

function mirror(c: ChartCandle, pivot: number): ChartCandle {
  return { o: round(2 * pivot - c.o), c: round(2 * pivot - c.c), h: round(2 * pivot - c.l), l: round(2 * pivot - c.h) };
}

/** Index of the last candle against the move before the displacement starts. */
export function lastOppositeBefore(candles: ChartCandle[], displacementStart: number, bullish: boolean): number {
  for (let i = displacementStart - 1; i >= 0; i--) {
    const down = candles[i].c < candles[i].o;
    if (bullish ? down : !down) return i;
  }
  return -1;
}

const locateOrderBlock = template({
  id: 'ob-locate',
  lessonId: 'order-blocks',
  objectiveId: 'locate-order-block',
  format: 'chart-pick',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const bullish = rng.next() < 0.5;
    const candles: ChartCandle[] = [];
    let p = 110;
    // A decline of down candles (one small up candle inside it at difficulty 3).
    const declineLen = 4;
    const upInside = difficulty === 3 ? rng.int(1, 2) : -1;
    for (let i = 0; i < declineLen; i++) {
      const isUp = i === upInside;
      const c = round(isUp ? p + rng.real(0.3, 0.8) : p - rng.real(1.2, 2.2));
      candles.push({ o: round(p), c, h: round(Math.max(p, c) + 0.4), l: round(Math.min(p, c) - 0.4) });
      p = c;
    }
    const obIdx = declineLen - 1;
    const dispStart = candles.length;
    for (let i = 0; i < 3; i++) {
      const c = round(p + rng.real(4, 6));
      candles.push({ o: round(p), c, h: round(c + 0.3), l: round(p - 0.3) });
      p = c;
    }
    const shown = bullish ? candles : candles.map((c) => mirror(c, 100));
    const firstOpposite = upInside === 0 ? 1 : 0;
    const picks = rng.shuffle([obIdx, firstOpposite, dispStart, dispStart + 2]);
    const label = (i: number) => LETTERS[picks.indexOf(i)];
    const word = bullish ? 'bullish' : 'bearish';
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `Which lettered candle is the ${word} order block?`,
        chart: { synthetic: true, caption: `A ${bullish ? 'decline' : 'rise'} followed by a ${bullish ? 'sharp move up' : 'sharp move down'}.`, candles: shown, annotations: [], picks: picks.map((index, k) => ({ index, label: LETTERS[k] })) },
        explanation: `A ${word} order block is the last ${bullish ? 'down' : 'up'} candle before the ${bullish ? 'upward' : 'downward'} displacement: candle ${label(obIdx)}.`,
        data: { candles: shown, dispStart, bullish, picks },
      },
      { text: label(obIdx), explanation: 'Correct: the last opposite candle before the displacement.' },
      picks
        .filter((i) => i !== obIdx)
        .map((i) => ({
          text: label(i),
          explanation: i === firstOpposite ? `Candle ${label(i)} is the first ${bullish ? 'down' : 'up'} candle of the move, not the last one before the displacement.` : `Candle ${label(i)} is part of the displacement itself.`,
        })),
      'chart-pick',
    );
  },
  solve(q) {
    const { candles, dispStart, bullish, picks } = q.data as { candles: ChartCandle[]; dispStart: number; bullish: boolean; picks: number[] };
    const i = lastOppositeBefore(candles, dispStart, bullish);
    return picks.includes(i) ? keyOf(q, LETTERS[picks.indexOf(i)]) : '';
  },
});

const obBounds = template({
  id: 'ob-bounds',
  lessonId: 'order-blocks',
  objectiveId: 'order-block-bounds',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const bullish = rng.next() < 0.5;
    const o = rng.real(300, 2500, 2);
    const body = rng.real(2, 8);
    const c = round(bullish ? o - body : o + body);
    const h = round(Math.max(o, c) + rng.real(0.8, 3));
    const l = round(Math.min(o, c) - rng.real(0.8, 3));
    const nextExtreme = bullish ? round(h + rng.real(4, 10)) : round(l - rng.real(4, 10));
    const range = (a: number, b: number) => `${num(Math.min(a, b))} to ${num(Math.max(a, b))}`;
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `This is the ${bullish ? 'bullish' : 'bearish'} order block candle. Using the full-range convention that StartOva’s structure engine uses, what zone does the block cover?`,
        scenario: `Open ${num(o)}, high ${num(h)}, low ${num(l)}, close ${num(c)}. The displacement candle after it reached ${num(nextExtreme)}.`,
        explanation: `The full-range convention runs from the candle’s low (${num(l)}) to its high (${num(h)}). Some analysts use the body only; the lesson uses the full range.`,
        data: { o, h, l, c },
      },
      { text: range(l, h), explanation: 'Correct: from the low to the high of the block candle.' },
      [
        { text: range(o, c), explanation: 'That is the body-only convention; the question asks for the full range.' },
        { text: bullish ? range(l, nextExtreme) : range(nextExtreme, h), explanation: 'That includes the displacement candle; the block is drawn from its own candle only.' },
        { text: bullish ? range(Math.max(o, c), h) : range(l, Math.min(o, c)), explanation: `That is only the ${bullish ? 'upper' : 'lower'} wick.` },
      ],
    );
  },
  solve(q) {
    const { h, l } = q.data as { h: number; l: number };
    return keyOf(q, `${num(l)} to ${num(h)}`);
  },
});

type ObStatus = 'Fresh' | 'Tested' | 'Broken';

interface LaterBar {
  h: number;
  l: number;
  c: number;
}

export function obStatus(bullish: boolean, top: number, bottom: number, later: LaterBar[]): ObStatus {
  const broken = later.some((b) => (bullish ? b.c < bottom : b.c > top));
  if (broken) return 'Broken';
  const entered = later.some((b) => (bullish ? b.l <= top : b.h >= bottom));
  return entered ? 'Tested' : 'Fresh';
}

const obStatusQ = template({
  id: 'ob-status',
  lessonId: 'order-blocks',
  objectiveId: 'order-block-status',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const bullish = rng.next() < 0.5;
    const bottom = rng.int(300, 2500);
    const top = round(bottom + rng.real(3, 8));
    const want = rng.pick<ObStatus>(['Fresh', 'Tested', 'Broken']);
    const s = bullish ? 1 : -1;
    const near = bullish ? top : bottom;
    const far = bullish ? bottom : top;
    // Bars after the displacement, described by their extreme toward the block and their close.
    const bar = (towardBlock: number, close: number): LaterBar => (bullish ? { l: round(towardBlock), c: round(close), h: round(Math.max(close, towardBlock) + 2) } : { h: round(towardBlock), c: round(close), l: round(Math.min(close, towardBlock) - 2) });
    const later: LaterBar[] = [bar(near + s * rng.real(6, 10), near + s * rng.real(10, 14))];
    if (want === 'Fresh') later.push(bar(near + s * rng.real(1, 4), near + s * rng.real(5, 9)));
    if (want === 'Tested') {
      // Difficulty 3: the wick pierces the far edge but the close stays inside the block or above it.
      const toward = difficulty === 3 ? far - s * rng.real(0.5, 2) : near - s * rng.real(0.5, (top - bottom) * 0.8);
      later.push(bar(toward, near + s * rng.real(1, 4)));
    }
    if (want === 'Broken') later.push(bar(far - s * rng.real(2, 5), far - s * rng.real(0.5, 1.5)));
    const ext = bullish ? 'low' : 'high';
    const answer = obStatus(bullish, top, bottom, later);
    const why: Record<ObStatus, string> = {
      Fresh: 'price has not returned into the block',
      Tested: 'price returned into the block, but no candle closed beyond its far edge',
      Broken: `a candle closed ${bullish ? 'below the block’s low' : 'above the block’s high'}`,
    };
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `A ${bullish ? 'bullish' : 'bearish'} order block covers ${num(bottom)} to ${num(top)}. The candles after the displacement are listed. What is the block’s status?`,
        scenario: later.map((b, i) => `Candle ${i + 1}: ${ext} ${num(bullish ? b.l : b.h)}, close ${num(b.c)}`).join('. ') + '.',
        explanation: `${answer}: ${why[answer]}.`,
        data: { bullish, top, bottom, later },
      },
      { text: answer, explanation: `Correct: ${why[answer]}.` },
      (['Fresh', 'Tested', 'Broken'] as ObStatus[]).filter((x) => x !== answer).map((x) => ({ text: x, explanation: x === 'Broken' ? 'Broken needs a close beyond the far edge; a wick does not count.' : `${x} would mean ${why[x]}.` })),
    );
  },
  solve(q) {
    const { bullish, top, bottom, later } = q.data as { bullish: boolean; top: number; bottom: number; later: LaterBar[] };
    return keyOf(q, obStatus(bullish, top, bottom, later));
  },
});

// ------------------------------------------------------------ fair value gaps

type GapKind = 'Bullish fair value gap' | 'Bearish fair value gap' | 'No fair value gap';

export function gapOf(c1: ChartCandle, c3: ChartCandle): GapKind {
  if (c1.h < c3.l) return 'Bullish fair value gap';
  if (c1.l > c3.h) return 'Bearish fair value gap';
  return 'No fair value gap';
}

function threeCandles(rng: Rng, kind: GapKind, base: number): ChartCandle[] {
  const up = kind === 'Bearish fair value gap' ? false : kind === 'Bullish fair value gap' ? true : rng.next() < 0.5;
  const s = up ? 1 : -1;
  const o1 = base;
  const c1 = round(o1 + s * rng.real(1, 2));
  const c1c = { o: o1, c: c1, h: round(Math.max(o1, c1) + 0.4), l: round(Math.min(o1, c1) - 0.4) };
  const o2 = c1;
  const c2 = round(o2 + s * rng.real(5, 8));
  const c2c = { o: o2, c: c2, h: round(Math.max(o2, c2) + 0.3), l: round(Math.min(o2, c2) - 0.3) };
  const o3 = c2;
  const c3 = round(o3 + s * rng.real(0.5, 1.5));
  let c3c = { o: o3, c: c3, h: round(Math.max(o3, c3) + 0.4), l: round(Math.min(o3, c3) - 0.4) };
  if (kind === 'No fair value gap') {
    // Candle 3 reaches back past candle 1's extreme, so the gap is closed.
    c3c = up ? { ...c3c, l: round(c1c.h - rng.real(0.2, 1)) } : { ...c3c, h: round(c1c.l + rng.real(0.2, 1)) };
  }
  return [c1c, c2c, c3c];
}

const fvgIdentify = template({
  id: 'fvg-identify',
  lessonId: 'fair-value-gaps',
  objectiveId: 'identify-fvg',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const kind = rng.pick<GapKind>(['Bullish fair value gap', 'Bearish fair value gap', 'No fair value gap']);
      const cs = threeCandles(rng, kind, rng.real(300, 2500, 2));
      if (gapOf(cs[0], cs[2]) !== kind) continue;
      const answer = kind;
      const all: GapKind[] = ['Bullish fair value gap', 'Bearish fair value gap', 'No fair value gap'];
      const useChart = difficulty >= 2;
      const text = cs.map((c, i) => `Candle ${i + 1}: open ${num(c.o)}, high ${num(c.h)}, low ${num(c.l)}, close ${num(c.c)}`).join('. ') + '.';
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'Do these three consecutive candles leave a fair value gap?',
          scenario: text,
          chart: useChart ? { synthetic: true, caption: 'Three consecutive candles.', candles: cs, annotations: [], picks: [0, 1, 2].map((index) => ({ index, label: String(index + 1) })) } : undefined,
          explanation:
            answer === 'Bullish fair value gap'
              ? `Candle 1’s high (${num(cs[0].h)}) is below candle 3’s low (${num(cs[2].l)}).`
              : answer === 'Bearish fair value gap'
                ? `Candle 1’s low (${num(cs[0].l)}) is above candle 3’s high (${num(cs[2].h)}).`
                : 'Candle 3’s range overlaps candle 1’s range, so every price between them was traded.',
          data: { c1: cs[0], c3: cs[2] },
        },
        { text: answer, explanation: 'Correct: compare candle 1’s extreme with candle 3’s opposite extreme.' },
        all.filter((g) => g !== answer).map((g) => ({ text: g, explanation: g === 'No fair value gap' ? 'There is a gap between candle 1 and candle 3; compare highs and lows, not opens and closes.' : `A ${g.toLowerCase()} needs ${g.startsWith('Bullish') ? 'candle 1’s high below candle 3’s low' : 'candle 1’s low above candle 3’s high'}.` })),
      );
    }
  },
  solve(q) {
    const { c1, c3 } = q.data as { c1: ChartCandle; c3: ChartCandle };
    return keyOf(q, gapOf(c1, c3));
  },
});

export function gapBounds(c1: ChartCandle, c3: ChartCandle): { bottom: number; top: number } | null {
  const g = gapOf(c1, c3);
  if (g === 'Bullish fair value gap') return { bottom: c1.h, top: c3.l };
  if (g === 'Bearish fair value gap') return { bottom: c3.h, top: c1.l };
  return null;
}

const fvgBounds = template({
  id: 'fvg-bounds',
  lessonId: 'fair-value-gaps',
  objectiveId: 'fvg-bounds',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const kind = rng.pick<GapKind>(['Bullish fair value gap', 'Bearish fair value gap']);
    const cs = threeCandles(rng, kind, rng.real(300, 2500, 2));
    const b = gapBounds(cs[0], cs[2])!;
    const r = (a: number, z: number) => `${num(Math.min(a, z))} to ${num(Math.max(a, z))}`;
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `These three candles leave a ${kind.toLowerCase()}. What are the gap’s bounds?`,
        scenario: cs.map((c, i) => `Candle ${i + 1}: open ${num(c.o)}, high ${num(c.h)}, low ${num(c.l)}, close ${num(c.c)}`).join('. ') + '.',
        explanation: kind === 'Bullish fair value gap' ? `From candle 1’s high (${num(b.bottom)}) to candle 3’s low (${num(b.top)}).` : `From candle 3’s high (${num(b.bottom)}) to candle 1’s low (${num(b.top)}).`,
        data: { c1: cs[0], c3: cs[2] },
      },
      { text: r(b.bottom, b.top), explanation: 'Correct.' },
      [
        { text: r(cs[1].l, cs[1].h), explanation: 'That is candle 2’s range; the gap is between candle 1 and candle 3.' },
        { text: r(cs[0].c, cs[2].o), explanation: 'That compares candle 1’s close with candle 3’s open; the gap uses highs and lows.' },
        { text: r(kind === 'Bullish fair value gap' ? cs[0].l : cs[0].h, kind === 'Bullish fair value gap' ? cs[2].h : cs[2].l), explanation: 'That spans from the far side of candle 1 to the far side of candle 3, not the untraded band between them.' },
      ],
    );
  },
  solve(q) {
    const { c1, c3 } = q.data as { c1: ChartCandle; c3: ChartCandle };
    const b = gapBounds(c1, c3);
    return b ? keyOf(q, `${num(b.bottom)} to ${num(b.top)}`) : '';
  },
});

const fvgWidth = template({
  id: 'fvg-width',
  lessonId: 'fair-value-gaps',
  objectiveId: 'fvg-bounds',
  format: 'numeric',
  difficulties: [2, 3],
  generate(rng, difficulty) {
    const kind = rng.pick<GapKind>(['Bullish fair value gap', 'Bearish fair value gap']);
    const cs = threeCandles(rng, kind, rng.real(300, 2500, 2));
    const b = gapBounds(cs[0], cs[2])!;
    const answer = round(b.top - b.bottom);
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `These three candles leave a ${kind.toLowerCase()}. How many points wide is the gap?`,
        scenario: cs.map((c, i) => `Candle ${i + 1}: open ${num(c.o)}, high ${num(c.h)}, low ${num(c.l)}, close ${num(c.c)}`).join('. ') + '.',
        explanation: `The gap runs from ${num(b.bottom)} to ${num(b.top)}, so it is ${num(answer)} points wide.`,
        data: { c1: cs[0], c3: cs[2] },
      },
      answer,
      0.011,
      'points',
      [
        { value: round(cs[1].h - cs[1].l), explanation: 'That is candle 2’s range; the gap is the untraded band between candle 1 and candle 3.' },
        { value: round(Math.abs(cs[2].o - cs[0].c)), explanation: 'That compares candle 1’s close with candle 3’s open; the gap uses highs and lows.' },
      ],
    );
  },
  solve(q) {
    const { c1, c3 } = q.data as { c1: ChartCandle; c3: ChartCandle };
    const b = gapBounds(c1, c3);
    return b ? round(b.top - b.bottom) : Number.NaN;
  },
});

type Fill = 'Filled' | 'Partly filled' | 'Not filled';

export function fillOf(bullish: boolean, bottom: number, top: number, extreme: number): Fill {
  if (bullish) return extreme <= bottom ? 'Filled' : extreme < top ? 'Partly filled' : 'Not filled';
  return extreme >= top ? 'Filled' : extreme > bottom ? 'Partly filled' : 'Not filled';
}

const fvgFilled = template({
  id: 'fvg-filled',
  lessonId: 'fair-value-gaps',
  objectiveId: 'fvg-filled',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const bullish = rng.next() < 0.5;
    const bottom = rng.real(300, 2500, 2);
    const top = round(bottom + rng.real(2, 6));
    const want = rng.pick<Fill>(difficulty === 1 ? ['Filled', 'Not filled'] : ['Filled', 'Partly filled', 'Not filled']);
    let extreme: number;
    if (bullish) extreme = want === 'Filled' ? round(bottom - rng.real(0, 2)) : want === 'Partly filled' ? round(bottom + rng.real(0.2, 0.8) * (top - bottom)) : round(top + rng.real(0.5, 3));
    else extreme = want === 'Filled' ? round(top + rng.real(0, 2)) : want === 'Partly filled' ? round(bottom + rng.real(0.2, 0.8) * (top - bottom)) : round(bottom - rng.real(0.5, 3));
    const answer = fillOf(bullish, bottom, top, extreme);
    const edge = bullish ? 'candle 1’s high' : 'candle 1’s low';
    const edgeVal = bullish ? bottom : top;
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `A ${bullish ? 'bullish' : 'bearish'} fair value gap runs from ${num(bottom)} to ${num(top)}. A later candle’s ${bullish ? 'low' : 'high'} is ${num(extreme)}. How does the lesson describe the gap now?`,
        explanation:
          answer === 'Filled'
            ? `The candle traded back to ${edge} (${num(edgeVal)}), so the gap is filled.`
            : answer === 'Partly filled'
              ? `The candle entered the band but did not reach ${edge} (${num(edgeVal)}).`
              : 'The candle did not enter the band at all.',
        data: { bullish, bottom, top, extreme },
      },
      { text: answer, explanation: 'Correct.' },
      (['Filled', 'Partly filled', 'Not filled'] as Fill[]).filter((f) => f !== answer).map((f) => ({ text: f, explanation: f === 'Filled' ? `Filled needs a trade back to ${edge} (${num(edgeVal)}).` : f === 'Partly filled' ? 'Partly filled means entering the band without reaching the far edge.' : 'Not filled means the candle did not enter the band.' })),
    );
  },
  solve(q) {
    const { bullish, bottom, top, extreme } = q.data as { bullish: boolean; bottom: number; top: number; extreme: number };
    return keyOf(q, fillOf(bullish, bottom, top, extreme));
  },
});

// ------------------------------------------------- the rulebook, seven steps

type SweepWord = 'A sweep' | 'A break, not a sweep' | 'Too shallow to count';
const sweepWord = (d: { pool: number; atr: number; low: number; close: number }): SweepWord => (d.close <= d.pool ? 'A break, not a sweep' : d.pool - d.low > 0.25 * d.atr ? 'A sweep' : 'Too shallow to count');

const stepsSweep = template({
  id: 'steps-sweep-measure',
  lessonId: 'institutional-steps',
  objectiveId: 'steps-measure',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const atr = rng.real(2, 20, 1), pool = rng.real(300, 2400, 1), kind = rng.int(0, 2), need = 0.25 * atr;
    const under = kind === 2 ? need * rng.real(0.2, difficulty === 3 ? 0.85 : 0.6, 2) : need * rng.real(difficulty === 3 ? 1.2 : 1.6, 4, 2);
    const low = round(pool - under), close = kind === 1 ? round(pool - under * rng.real(0.2, 0.7, 2)) : round(pool + atr * rng.real(0.1, 0.5, 2));
    const d = { pool, atr, low, close }, answer = sweepWord(d);
    const why: Record<SweepWord, string> = {
      'A sweep': `The candle went ${num(round(pool - low))} under, more than 0.25 × ${num(atr, 1)} = ${num(need)}, and closed back above.`,
      'A break, not a sweep': `The close of ${num(close)} is not back above ${num(pool, 1)}.`,
      'Too shallow to count': `The candle went only ${num(round(pool - low))} under; the rule asks for more than 0.25 × ${num(atr, 1)} = ${num(need)}.`,
    };
    return mcq(
      { templateId: this.id, objectiveId: this.objectiveId, difficulty, prompt: 'By the measure of the lesson, what is this candle?', scenario: `Two lows stand at ${num(pool, 1)}. ATR is ${num(atr, 1)}. The next candle has a low of ${num(low)} and closes at ${num(close)}.`, explanation: why[answer], data: d },
      { text: answer, explanation: why[answer] },
      (Object.keys(why) as SweepWord[]).filter((w) => w !== answer).map((w) => ({ text: w, explanation: `Not here. ${why[answer]}` })),
    );
  },
  solve(q) {
    return keyOf(q, sweepWord(q.data as { pool: number; atr: number; low: number; close: number }));
  },
});

const stepsMove = template({
  id: 'steps-move-size',
  lessonId: 'institutional-steps',
  objectiveId: 'steps-measure',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const atr = rng.real(2, 20, 1), open = rng.real(300, 2400, difficulty === 1 ? 0 : 1), answer = round(open + 1.5 * atr);
    return numeric(
      { templateId: this.id, objectiveId: this.objectiveId, difficulty, prompt: 'A move up starts at this open. What is the lowest close, within six candles, at which it counts as a strong move?', scenario: `The first candle opens at ${num(open, 1)}. ATR is ${num(atr, 1)}.`, explanation: `1.5 × ${num(atr, 1)} = ${num(1.5 * atr)}, added to ${num(open, 1)}.`, data: { atr, open } },
      answer, 0.02, undefined,
      [{ value: round(open + atr), explanation: 'That is one ATR. The rule asks for one and a half.' }, { value: round(open - 1.5 * atr), explanation: 'That is the measure for a move down.' }],
    );
  },
  solve(q) {
    const { atr, open } = q.data as { atr: number; open: number };
    return round(open + 1.5 * atr);
  },
});

const REACHED = [
  { s: 'Equal lows were swept, a strong move followed, and a candle has just closed above the last swing high.', a: 'Waiting for the return to the block' },
  { s: 'Equal lows were swept and price closed back above them. No strong move has followed yet.', a: 'Waiting for a strong move' },
  { s: 'A sweep and a strong move are done. No candle has closed above the last swing high.', a: 'Waiting for a break of structure' },
  { s: 'Every step up to the break of structure is done. Price has now traded back into the block for the first time.', a: 'All steps are done' },
  { s: 'Structure broke after the sweep, and then price traded under the low of the sweep.', a: 'The setup has ended' },
  { s: 'After the strong move, price came back into the block before any candle closed above the last swing high.', a: 'The setup has ended' },
  { s: 'Structure broke after the sweep, and then a candle closed below the bottom of the block.', a: 'The setup has ended' },
] as const;

const stepsState = template({
  id: 'steps-state-of-setup',
  lessonId: 'institutional-steps',
  objectiveId: 'steps-state',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const item = rng.pick(REACHED), level = rng.real(300, 2400, 1), all = Array.from(new Set(REACHED.map((r) => r.a)));
    return mcq(
      { templateId: this.id, objectiveId: this.objectiveId, difficulty, prompt: 'Where does this setup stand in the rulebook?', scenario: `The equal lows are at ${num(level, 1)}. ${item.s}`, explanation: `${item.a}. The steps count only in their order: liquidity, sweep, strong move, break of structure, order block, first return.`, data: { s: item.s } },
      { text: item.a, explanation: 'Correct.' },
      rng.shuffle(all.filter((a) => a !== item.a)).slice(0, 3).map((text) => ({ text, explanation: 'The steps described do not lead there.' })),
    );
  },
  solve(q) {
    return keyOf(q, REACHED.find((r) => r.s === (q.data as { s: string }).s)!.a);
  },
});

const PROOF_STATEMENTS = [
  { s: 'an order block shows which institution traded there.', t: false, why: 'It is a candle before a fast move. It names nobody.' },
  { s: 'the published FII and DII cash figures describe the whole market, not one stock.', t: true, why: 'They are totals of a finished day.' },
  { s: 'a setup is complete on the candle that breaks structure.', t: false, why: 'The first return to the block has not happened yet.' },
  { s: 'a fair value gap is recorded but not required.', t: true, why: 'Step five is extra evidence in the rulebook.' },
  { s: 'a missing reading counts as agreement.', t: false, why: 'A missing reading counts for nothing.' },
] as const;

const stepsProof = template({
  id: 'steps-proof-tf',
  lessonId: 'institutional-steps',
  objectiveId: 'steps-limits',
  format: 'true-false',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const item = rng.pick(PROOF_STATEMENTS);
    return trueFalse({ templateId: this.id, objectiveId: this.objectiveId, difficulty, prompt: `True or false: ${item.s}`, explanation: item.why, data: { s: item.s } }, item.t, item.why);
  },
  solve(q) {
    return PROOF_STATEMENTS.find((x) => x.s === (q.data as { s: string }).s)!.t ? 'true' : 'false';
  },
});

export const SMC_TEMPLATES: QuestionTemplate[] = [smcOrder, smcNextStep, displacement, smcLimits, locateOrderBlock, obBounds, obStatusQ, fvgIdentify, fvgBounds, fvgWidth, fvgFilled, stepsSweep, stepsMove, stepsState, stepsProof];
