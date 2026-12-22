import { num, round } from '../rng';
import type { ChartCandle, Difficulty, QuestionTemplate, Rng } from '../types';
import { keyOf, mcq, numeric, template, trueFalse } from './helpers';

/** Candlestick anatomy and shapes. Every answer is measured from the generated prices. */

type Measure = 'body' | 'upper wick' | 'lower wick' | 'range';

function measure(c: ChartCandle, m: Measure): number {
  switch (m) {
    case 'body':
      return round(Math.abs(c.c - c.o));
    case 'upper wick':
      return round(c.h - Math.max(c.o, c.c));
    case 'lower wick':
      return round(Math.min(c.o, c.c) - c.l);
    case 'range':
      return round(c.h - c.l);
  }
}

const MEASURE_RULE: Record<Measure, string> = {
  body: 'the body is |close − open|',
  'upper wick': 'the upper wick is high − max(open, close)',
  'lower wick': 'the lower wick is min(open, close) − low',
  range: 'the range is high − low',
};

/** A candle with distinct body and wick sizes, so every measure gives a different number. */
function candle(rng: Rng, difficulty: Difficulty): ChartCandle {
  for (;;) {
    const base = rng.int(80, 2400);
    const scale = difficulty === 1 ? 1 : difficulty === 2 ? 2 : 5;
    const o = round(base + rng.real(-2, 2) * scale, 2);
    const body = rng.real(0.6, 3.2) * scale;
    const up = rng.next() < 0.5;
    const c = round(up ? o + body : o - body, 2);
    const h = round(Math.max(o, c) + rng.real(0.3, 2.6) * scale, 2);
    const l = round(Math.min(o, c) - rng.real(0.3, 2.6) * scale, 2);
    const cdl = { o, h, l, c };
    const values = (['body', 'upper wick', 'lower wick', 'range'] as Measure[]).map((m) => measure(cdl, m));
    if (new Set(values).size === 4 && values.every((v) => v > 0)) return cdl;
  }
}

const ohlc = (c: ChartCandle) => `Open ${num(c.o)}, high ${num(c.h)}, low ${num(c.l)}, close ${num(c.c)}.`;

const measureMcq = template({
  id: 'ca-measure-mcq',
  lessonId: 'candlestick-anatomy',
  objectiveId: 'read-ohlc',
  format: 'multiple-choice',
  difficulties: [1, 2],
  generate(rng, difficulty) {
    const c = candle(rng, difficulty);
    const asked = rng.pick<Measure>(['body', 'upper wick', 'lower wick']);
    const others = (['body', 'upper wick', 'lower wick', 'range'] as Measure[]).filter((m) => m !== asked);
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `How long is this candle’s ${asked}?`,
        scenario: ohlc(c),
        explanation: `By definition ${MEASURE_RULE[asked]}, which gives ${num(measure(c, asked))}.`,
        data: { candle: c, asked },
      },
      { text: num(measure(c, asked)), explanation: `Correct: ${MEASURE_RULE[asked]}.` },
      others.map((m) => ({ text: num(measure(c, m)), explanation: `That is the ${m}: ${MEASURE_RULE[m]}.` })),
    );
  },
  solve(q) {
    const { candle: c, asked } = q.data as { candle: ChartCandle; asked: Measure };
    return keyOf(q, num(measure(c, asked)));
  },
});

const measureNumeric = template({
  id: 'ca-measure-numeric',
  lessonId: 'candlestick-anatomy',
  objectiveId: 'read-ohlc',
  format: 'numeric',
  difficulties: [2, 3],
  generate(rng, difficulty) {
    const c = candle(rng, difficulty);
    const asked = rng.pick<Measure>(['body', 'upper wick', 'lower wick', 'range']);
    const others = (['body', 'upper wick', 'lower wick', 'range'] as Measure[]).filter((m) => m !== asked);
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `What is the ${asked} of this candle?`,
        scenario: ohlc(c),
        explanation: `By definition ${MEASURE_RULE[asked]}, which gives ${num(measure(c, asked))}.`,
        data: { candle: c, asked },
      },
      measure(c, asked),
      0.011,
      undefined,
      others.map((m) => ({ value: measure(c, m), explanation: `That is the ${m} (${MEASURE_RULE[m]}).` })),
    );
  },
  solve(q) {
    const { candle: c, asked } = q.data as { candle: ChartCandle; asked: Measure };
    return measure(c, asked);
  },
});

const direction = template({
  id: 'ca-direction-tf',
  lessonId: 'candlestick-anatomy',
  objectiveId: 'candle-direction',
  format: 'true-false',
  difficulties: [1, 2],
  generate(rng, difficulty) {
    const c = candle(rng, difficulty);
    const claimUp = rng.next() < 0.5;
    const isUp = c.c > c.o;
    return trueFalse(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `True or false: this is ${claimUp ? 'an up' : 'a down'} candle.`,
        scenario: ohlc(c),
        explanation: `The close (${num(c.c)}) is ${isUp ? 'above' : 'below'} the open (${num(c.o)}), so it is ${isUp ? 'an up' : 'a down'} candle. High and low do not decide direction.`,
        data: { candle: c, claimUp },
      },
      claimUp === isUp,
      `Direction is decided by the close against the open: here the close is ${isUp ? 'above' : 'below'} the open.`,
    );
  },
  solve(q) {
    const { candle: c, claimUp } = q.data as { candle: ChartCandle; claimUp: boolean };
    return claimUp === c.c > c.o ? 'true' : 'false';
  },
});

const directionPick = template({
  id: 'ca-direction-pick',
  lessonId: 'candlestick-anatomy',
  objectiveId: 'candle-direction',
  format: 'chart-pick',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const wantUp = rng.next() < 0.5;
    const candles: ChartCandle[] = [];
    const target = rng.int(0, 3);
    for (let i = 0; i < 4; i++) {
      let c = candle(rng, 1);
      const shouldBeUp = i === target ? wantUp : !wantUp;
      if (c.c > c.o !== shouldBeUp) c = { o: c.c, c: c.o, h: c.h, l: c.l };
      candles.push(c);
    }
    // Same scale for the chart: shift every candle near one price.
    const anchor = 100;
    const shifted = candles.map((c, i) => {
      const d = anchor + i * 1.5 - c.o;
      return { o: round(c.o + d), h: round(c.h + d), l: round(c.l + d), c: round(c.c + d) };
    });
    const labels = ['A', 'B', 'C', 'D'];
    const word = wantUp ? 'up' : 'down';
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `Which candle is the only ${word} candle?`,
        chart: { synthetic: true, caption: 'Four candles labelled A to D.', candles: shifted, annotations: [], picks: labels.map((label, index) => ({ index, label })) },
        explanation: `Candle ${labels[target]} is the only one whose close is ${wantUp ? 'above' : 'below'} its open.`,
        data: { candles: shifted, wantUp },
      },
      { text: labels[target], explanation: `Correct: its close is ${wantUp ? 'above' : 'below'} its open.` },
      labels.filter((_, i) => i !== target).map((l) => ({ text: l, explanation: `Candle ${l} closed ${wantUp ? 'below' : 'above'} its open, so it is ${wantUp ? 'a down' : 'an up'} candle.` })),
      'chart-pick',
    );
  },
  solve(q) {
    const { candles, wantUp } = q.data as { candles: ChartCandle[]; wantUp: boolean };
    const i = candles.findIndex((c) => c.c > c.o === wantUp);
    return keyOf(q, ['A', 'B', 'C', 'D'][i]);
  },
});

const rangeVsBody = template({
  id: 'ca-range-pick',
  lessonId: 'candlestick-anatomy',
  objectiveId: 'range-vs-body',
  format: 'chart-pick',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const askRange = rng.next() < 0.5;
    const anchor = 100;
    // Build candles where the largest body and the largest range are different candles.
    for (;;) {
      const candles: ChartCandle[] = [0, 1, 2, 3].map((i) => {
        const o = anchor + i * 1.2;
        const body = rng.real(0.3, 2.2);
        const up = rng.next() < 0.5;
        const c = round(up ? o + body : o - body);
        return { o: round(o), c, h: round(Math.max(o, c) + rng.real(0.1, 2.4)), l: round(Math.min(o, c) - rng.real(0.1, 2.4)) };
      });
      const bodies = candles.map((c) => measure(c, 'body'));
      const ranges = candles.map((c) => measure(c, 'range'));
      const bi = bodies.indexOf(Math.max(...bodies));
      const ri = ranges.indexOf(Math.max(...ranges));
      const uniqueMax = bodies.filter((b) => b === bodies[bi]).length === 1 && ranges.filter((r) => r === ranges[ri]).length === 1;
      if (bi === ri || !uniqueMax) continue;
      const labels = ['A', 'B', 'C', 'D'];
      const answer = askRange ? ri : bi;
      const trap = askRange ? bi : ri;
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: `Which candle has the largest ${askRange ? 'range (high to low)' : 'body (open to close)'}?`,
          chart: { synthetic: true, caption: 'Four candles labelled A to D.', candles, annotations: [], picks: labels.map((label, index) => ({ index, label })) },
          explanation: `${askRange ? 'Range includes the wicks' : 'The body ignores the wicks'}: candle ${labels[answer]} measures ${num(askRange ? ranges[answer] : bodies[answer])}.`,
          data: { candles, askRange },
        },
        { text: labels[answer], explanation: 'Correct.' },
        labels
          .map((l, i) => ({ l, i }))
          .filter(({ i }) => i !== answer)
          .map(({ l, i }) => ({
            text: l,
            explanation: i === trap ? `Candle ${l} has the largest ${askRange ? 'body' : 'range'}, not the largest ${askRange ? 'range' : 'body'}.` : `Candle ${l} measures ${num(askRange ? ranges[i] : bodies[i])}, less than ${labels[answer]}.`,
          })),
        'chart-pick',
      );
    }
  },
  solve(q) {
    const { candles, askRange } = q.data as { candles: ChartCandle[]; askRange: boolean };
    const v = candles.map((c) => measure(c, askRange ? 'range' : 'body'));
    return keyOf(q, ['A', 'B', 'C', 'D'][v.indexOf(Math.max(...v))]);
  },
});

// ------------------------------------------------------------------ shapes

type Shape = 'Doji' | 'Hammer' | 'Shooting star' | 'None of these';

/** The lesson's working rules, applied to one candle. */
export function shapeOf(c: ChartCandle): Shape {
  const range = c.h - c.l;
  const body = Math.abs(c.c - c.o);
  const upper = c.h - Math.max(c.o, c.c);
  const lower = Math.min(c.o, c.c) - c.l;
  if (range <= 0) return 'None of these';
  if (body < 0.1 * range) return 'Doji';
  if (lower >= 2 * body && upper <= body) return 'Hammer';
  if (upper >= 2 * body && lower <= body) return 'Shooting star';
  return 'None of these';
}

function shapeCandle(rng: Rng, shape: Shape): ChartCandle {
  for (;;) {
    const o = rng.real(95, 105);
    let c: ChartCandle;
    if (shape === 'Doji') {
      const cl = round(o + rng.real(-0.08, 0.08));
      c = { o, c: cl, h: round(Math.max(o, cl) + rng.real(0.8, 2)), l: round(Math.min(o, cl) - rng.real(0.8, 2)) };
    } else if (shape === 'Hammer') {
      const body = rng.real(0.4, 1);
      const cl = round(rng.next() < 0.5 ? o + body : o - body);
      c = { o, c: cl, h: round(Math.max(o, cl) + rng.real(0, body * 0.6)), l: round(Math.min(o, cl) - rng.real(body * 2.3, body * 4)) };
    } else if (shape === 'Shooting star') {
      const body = rng.real(0.4, 1);
      const cl = round(rng.next() < 0.5 ? o + body : o - body);
      c = { o, c: cl, l: round(Math.min(o, cl) - rng.real(0, body * 0.6)), h: round(Math.max(o, cl) + rng.real(body * 2.3, body * 4)) };
    } else {
      const body = rng.real(1.2, 2.5);
      const cl = round(rng.next() < 0.5 ? o + body : o - body);
      c = { o, c: cl, h: round(Math.max(o, cl) + rng.real(0.2, 0.9)), l: round(Math.min(o, cl) - rng.real(0.2, 0.9)) };
    }
    if (shapeOf(c) === shape) return c;
  }
}

const SHAPE_WHY: Record<Shape, string> = {
  Doji: 'a doji has a body under 10% of its range',
  Hammer: 'a hammer has a lower wick at least twice the body and little upper wick',
  'Shooting star': 'a shooting star has an upper wick at least twice the body and little lower wick',
  'None of these': 'its body is large compared with both wicks, so none of the three rules fits',
};

const shapeName = template({
  id: 'cp-shape-mcq',
  lessonId: 'candlestick-patterns',
  objectiveId: 'identify-wick-rejection',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const shape = rng.pick<Shape>(difficulty === 1 ? ['Hammer', 'Shooting star'] : ['Hammer', 'Shooting star', 'Doji', 'None of these']);
    const c = shapeCandle(rng, shape);
    const all: Shape[] = ['Doji', 'Hammer', 'Shooting star', 'None of these'];
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: 'Using this lesson’s working rules, which shape is this candle?',
        scenario: ohlc(c),
        explanation: `Body ${num(Math.abs(c.c - c.o))}, upper wick ${num(c.h - Math.max(c.o, c.c))}, lower wick ${num(Math.min(c.o, c.c) - c.l)}: ${SHAPE_WHY[shape]}.`,
        data: { candle: c },
      },
      { text: shape, explanation: `Correct: ${SHAPE_WHY[shape]}.` },
      all
        .filter((s) => s !== shape)
        .map((s) => ({
          text: s,
          explanation: s === 'None of these' ? `One rule does fit: ${SHAPE_WHY[shape]}.` : `Not a ${s.toLowerCase()}: ${SHAPE_WHY[s]}, and these measurements do not fit that rule.`,
        })),
    );
  },
  solve(q) {
    return keyOf(q, shapeOf((q.data as { candle: ChartCandle }).candle));
  },
});

const dojiPick = template({
  id: 'cp-doji-pick',
  lessonId: 'candlestick-patterns',
  objectiveId: 'identify-doji',
  format: 'chart-pick',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const target = rng.int(0, 3);
    const fillers: Shape[] = difficulty === 1 ? ['None of these'] : ['None of these', 'Hammer', 'Shooting star'];
    const candles = [0, 1, 2, 3].map((i) => {
      const c = shapeCandle(rng, i === target ? 'Doji' : rng.pick(fillers));
      const d = 100 + i * 1.5 - c.o;
      return { o: round(c.o + d), h: round(c.h + d), l: round(c.l + d), c: round(c.c + d) };
    });
    const labels = ['A', 'B', 'C', 'D'];
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: 'Which candle is a doji (body under 10% of its range)?',
        chart: { synthetic: true, caption: 'Four candles labelled A to D.', candles, annotations: [], picks: labels.map((label, index) => ({ index, label })) },
        explanation: `Candle ${labels[target]} opened and closed almost at the same price compared with how far it travelled.`,
        data: { candles },
      },
      { text: labels[target], explanation: 'Correct: its body is under 10% of its range.' },
      labels
        .filter((_, i) => i !== target)
        .map((l) => {
          const c = candles[labels.indexOf(l)];
          return { text: l, explanation: `Candle ${l}: body ${num(Math.abs(c.c - c.o))} of a ${num(c.h - c.l)} range, more than 10%.` };
        }),
      'chart-pick',
    );
  },
  solve(q) {
    const i = (q.data as { candles: ChartCandle[] }).candles.findIndex((c) => shapeOf(c) === 'Doji');
    return keyOf(q, ['A', 'B', 'C', 'D'][i]);
  },
});

type Pair = 'Bullish engulfing' | 'Bearish engulfing' | 'Not engulfing';

export function pairOf(a: ChartCandle, b: ChartCandle): Pair {
  const aTop = Math.max(a.o, a.c);
  const aBot = Math.min(a.o, a.c);
  const bTop = Math.max(b.o, b.c);
  const bBot = Math.min(b.o, b.c);
  const covers = bTop > aTop && bBot < aBot;
  if (covers && a.c < a.o && b.c > b.o) return 'Bullish engulfing';
  if (covers && a.c > a.o && b.c < b.o) return 'Bearish engulfing';
  return 'Not engulfing';
}

const engulfing = template({
  id: 'cp-engulfing-mcq',
  lessonId: 'candlestick-patterns',
  objectiveId: 'identify-engulfing',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const kind = rng.pick<Pair>(['Bullish engulfing', 'Bearish engulfing', 'Not engulfing']);
    for (;;) {
      const o1 = rng.real(98, 102);
      const b1 = rng.real(0.5, 1.5);
      const firstDown = kind === 'Bullish engulfing' ? true : kind === 'Bearish engulfing' ? false : rng.next() < 0.5;
      const c1 = round(firstDown ? o1 - b1 : o1 + b1);
      const a: ChartCandle = { o: o1, c: c1, h: round(Math.max(o1, c1) + 0.3), l: round(Math.min(o1, c1) - 0.3) };
      let o2: number;
      let c2: number;
      if (kind === 'Not engulfing') {
        // Either same direction, or a body that does not fully cover (harder at difficulty 3).
        const partial = difficulty === 3 || rng.next() < 0.5;
        o2 = partial ? round(firstDown ? c1 + 0.1 : c1 - 0.1) : c1;
        c2 = partial ? round(firstDown ? o1 - 0.2 : o1 + 0.2) : round(firstDown ? c1 - b1 : c1 + b1);
      } else {
        o2 = round(firstDown ? c1 - rng.real(0.1, 0.4) : c1 + rng.real(0.1, 0.4));
        c2 = round(firstDown ? o1 + rng.real(0.2, 0.8) : o1 - rng.real(0.2, 0.8));
      }
      const b: ChartCandle = { o: o2, c: c2, h: round(Math.max(o2, c2) + 0.3), l: round(Math.min(o2, c2) - 0.3) };
      if (pairOf(a, b) !== kind) continue;
      const all: Pair[] = ['Bullish engulfing', 'Bearish engulfing', 'Not engulfing'];
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'How is this two-candle sequence described?',
          scenario: `First candle: ${ohlc(a)} Second candle: ${ohlc(b)}`,
          explanation:
            kind === 'Not engulfing'
              ? 'An engulfing pair needs the second body to cover the first body completely and to point the other way; this pair does not meet both conditions.'
              : `The second body (${num(Math.min(o2, c2))} to ${num(Math.max(o2, c2))}) covers the first body (${num(Math.min(o1, c1))} to ${num(Math.max(o1, c1))}) and points the other way.`,
          data: { a, b },
        },
        { text: kind, explanation: 'Correct.' },
        all.filter((p) => p !== kind).map((p) => ({ text: p, explanation: p === 'Not engulfing' ? 'The second body does cover the first and reverses direction.' : `A ${p.toLowerCase()} needs ${p.startsWith('Bullish') ? 'a down candle then a larger up candle' : 'an up candle then a larger down candle'}; the bodies here do not match that.` })),
      );
    }
  },
  solve(q) {
    const { a, b } = q.data as { a: ChartCandle; b: ChartCandle };
    return keyOf(q, pairOf(a, b));
  },
});

const CONTEXT_STATEMENTS: Array<{ s: string; t: boolean; why: string }> = [
  { s: 'A hammer on its own shows that price will rise in the next session.', t: false, why: 'A shape describes the session that printed it; on its own it is a description, not a signal.' },
  { s: 'The same candle shape can describe different things depending on where it appears on the chart.', t: true, why: 'A hammer at a support zone after a fall records something different from a hammer in the middle of a range.' },
  { s: 'A hammer in the middle of a sideways range carries the same meaning as a hammer after a long fall into a support zone.', t: false, why: 'The lesson’s point is that context decides: the place where a shape appears changes what it records.' },
  { s: 'Reading where a shape appears, such as at a zone or within a trend, is part of describing it.', t: true, why: 'Support and resistance and trend give the context a shape is read in.' },
  { s: 'A green candle shows the next candle will also be green.', t: false, why: 'Colour only compares close with open for that one period.' },
  { s: 'A shooting star is a forecast, whatever came before it.', t: false, why: 'Without context a shape is only a description of one period.' },
]

const patternContext = template({
  id: 'cp-context-tf',
  lessonId: 'candlestick-patterns',
  objectiveId: 'pattern-context',
  format: 'true-false',
  difficulties: [1, 2],
  generate(rng, difficulty) {
    const item = rng.pick(CONTEXT_STATEMENTS);
    return trueFalse(
      { templateId: this.id, objectiveId: this.objectiveId, difficulty, prompt: `True or false: ${item.s}`, explanation: item.why, data: { s: item.s } },
      item.t,
      item.why,
    );
  },
  solve(q) {
    const item = CONTEXT_STATEMENTS.find((x) => x.s === (q.data as { s: string }).s)!;
    return item.t ? 'true' : 'false';
  },
});

export const CANDLESTICK_TEMPLATES: QuestionTemplate[] = [
  measureMcq,
  measureNumeric,
  direction,
  directionPick,
  rangeVsBody,
  shapeName,
  dojiPick,
  engulfing,
  patternContext,
];

