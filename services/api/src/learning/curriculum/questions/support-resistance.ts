import { num, round } from '../rng';
import type { ChartCandle, QuestionTemplate, Rng } from '../types';
import { keyOf, mcq, template, trueFalse } from './helpers';

/** Support and resistance: identifying, classifying, evaluating and role reversal. */

type Side = 'support' | 'resistance';

const band = (lo: number, hi: number) => `${num(lo)} to ${num(hi)}`;

/**
 * The largest group of turning points that fit inside `width`, scanning the
 * sorted values. The zone is drawn from the lowest to the highest of them.
 */
export function clusterBand(points: number[], width: number): { lo: number; hi: number; count: number } {
  const s = [...points].sort((a, b) => a - b);
  let best = { lo: s[0], hi: s[0], count: 1 };
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] - s[i] <= width + 1e-9) j++;
    if (j - i + 1 > best.count) best = { lo: s[i], hi: s[j], count: j - i + 1 };
  }
  return best;
}

const identifyZone = template({
  id: 'sr-identify-zone',
  lessonId: 'support-resistance',
  objectiveId: 'identify-zones',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const side = rng.pick<Side>(['support', 'resistance']);
    const width = difficulty === 3 ? 6 : 10;
    const centre = rng.int(400, 3000);
    const clusterSize = difficulty === 1 ? 3 : rng.int(2, 3);
    const cluster: number[] = [];
    for (let i = 0; i < clusterSize; i++) cluster.push(round(centre + rng.real(width * 0.1, width * 0.9)));
    cluster[0] = round(centre);
    cluster[1] = round(centre + width * rng.real(0.6, 1, 2));
    // Isolated turning points, far from the cluster and from each other.
    const away = (k: number) => round(centre + (side === 'support' ? 1 : -1) * (k * width * 4 + rng.real(5, 15)) * (rng.next() < 0.5 ? 1 : -1));
    const loners = [away(2), away(4)];
    const all = rng.shuffle([...cluster, ...loners]);
    const z = clusterBand(all, width);
    const spanAll = { lo: Math.min(...all), hi: Math.max(...all) };
    const single = loners[0];
    const word = side === 'support' ? 'swing lows' : 'swing highs';
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `These are recent ${word} on one chart. Which band is the ${side} zone, drawn as the lesson describes?`,
        scenario: `${word[0].toUpperCase()}${word.slice(1)}: ${all.map((v) => num(v)).join(', ')}. Treat turning points within ${width} points of each other as the same area.`,
        explanation: `${z.count} turning points sit within ${width} points (${z.lo.toFixed(2)} to ${z.hi.toFixed(2)}); the zone runs from the lowest to the highest of them. The other values are isolated.`,
        data: { all, width },
      },
      { text: band(z.lo, z.hi), explanation: 'Correct: the band covers the repeated turning points.' },
      [
        { text: band(spanAll.lo, spanAll.hi), explanation: 'That band covers every value, including isolated turning points that are not part of a repeated reaction.' },
        { text: band(round(single - width / 2), round(single + width / 2)), explanation: 'That band is drawn around a single turning point; a zone needs two or more.' },
        { text: band(z.lo, z.lo), explanation: 'A zone is a band from the lowest to the highest turning point, not one exact price.' },
      ],
    );
  },
  solve(q) {
    const { all, width } = q.data as { all: number[]; width: number };
    const z = clusterBand(all, width);
    return keyOf(q, band(z.lo, z.hi));
  },
});

type Outcome = 'Reaction' | 'Breakout' | 'False breakout';

interface Bar {
  h: number;
  l: number;
  c: number;
}

/** The lesson's definitions, judged on closes. Bars come after price reached the zone. */
export function outcomeAt(side: Side, top: number, bottom: number, bars: Bar[]): Outcome {
  const beyond = (b: Bar) => (side === 'resistance' ? b.c > top : b.c < bottom);
  const first = bars.findIndex(beyond);
  if (first < 0) return 'Reaction';
  return bars.slice(first + 1).every(beyond) ? 'Breakout' : 'False breakout';
}

function reactionBars(rng: Rng, side: Side, top: number, bottom: number, outcome: Outcome): Bar[] {
  const h = top - bottom;
  const dir = side === 'resistance' ? 1 : -1;
  const edge = side === 'resistance' ? top : bottom; // the far edge price must close beyond
  const near = side === 'resistance' ? bottom : top; // the side price came from
  const bar = (c: number, poke: number): Bar => {
    const cc = round(c);
    const ext = round(cc + dir * poke);
    return dir > 0 ? { c: cc, h: Math.max(cc, ext), l: round(cc - rng.real(0.5, 2)) } : { c: cc, l: Math.min(cc, ext), h: round(cc + rng.real(0.5, 2)) };
  };
  if (outcome === 'Reaction') {
    // Wicks into or through the zone, closes back on the near side.
    return [bar(near - dir * rng.real(0.3, 1.5), h * rng.real(0.6, 1.6)), bar(near - dir * rng.real(1, 3), h * 0.3), bar(near - dir * rng.real(2, 5), 0.5), bar(near - dir * rng.real(3, 7), 0.5)];
  }
  if (outcome === 'Breakout') {
    return [bar(edge + dir * rng.real(0.5, 2), 1), bar(edge + dir * rng.real(1, 3), 1), bar(edge + dir * rng.real(2, 5), 1), bar(edge + dir * rng.real(3, 6), 1)];
  }
  return [bar(edge + dir * rng.real(0.5, 2), 1), bar(edge + dir * rng.real(0.2, 1.5), 0.5), bar(near - dir * rng.real(0.2, 2), 0.5), bar(near - dir * rng.real(1, 4), 0.5)];
}

const OUTCOME_WHY: Record<Outcome, string> = {
  Reaction: 'no candle closed beyond the zone; any poke through it was a wick',
  Breakout: 'a candle closed beyond the zone and every later close stayed beyond it',
  'False breakout': 'a candle closed beyond the zone, but a later close came back inside or through it',
};

function classifyBase(rng: Rng) {
  const side = rng.pick<Side>(['support', 'resistance']);
  const bottom = rng.int(300, 2500);
  const top = round(bottom + rng.real(3, 8));
  const outcome = rng.pick<Outcome>(['Reaction', 'Breakout', 'False breakout']);
  return { side, bottom, top, outcome, bars: reactionBars(rng, side, top, bottom, outcome) };
}

function classifyOptions(outcome: Outcome) {
  const all: Outcome[] = ['Reaction', 'Breakout', 'False breakout'];
  return {
    correct: { text: outcome, explanation: `Correct: ${OUTCOME_WHY[outcome]}.` },
    wrong: all.filter((o) => o !== outcome).map((o) => ({ text: o, explanation: `A ${o.toLowerCase()} would need: ${OUTCOME_WHY[o]}. That is not what the closes show.` })),
  };
}

const classifyText = template({
  id: 'sr-classify-text',
  lessonId: 'support-resistance',
  objectiveId: 'classify-reaction',
  format: 'multiple-choice',
  difficulties: [1, 2],
  generate(rng, difficulty) {
    const { side, bottom, top, outcome, bars } = classifyBase(rng);
    const ext = side === 'resistance' ? 'high' : 'low';
    const o = classifyOptions(outcome);
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `Price reached a ${side} zone at ${band(bottom, top)}. The next four candles are listed. What did price do at the zone?`,
        scenario: bars.map((b, i) => `Candle ${i + 1}: ${ext} ${num(side === 'resistance' ? b.h : b.l)}, close ${num(b.c)}`).join('. ') + '.',
        explanation: `Closes decide, not wicks: ${OUTCOME_WHY[outcome]}.`,
        data: { side, bottom, top, bars },
      },
      o.correct,
      o.wrong,
    );
  },
  solve(q) {
    const { side, bottom, top, bars } = q.data as { side: Side; bottom: number; top: number; bars: Bar[] };
    return keyOf(q, outcomeAt(side, top, bottom, bars));
  },
});

function toCandles(side: Side, top: number, bottom: number, bars: Bar[]): ChartCandle[] {
  // Approach candles from the near side, then the four bars under test.
  const dir = side === 'resistance' ? 1 : -1;
  const near = side === 'resistance' ? bottom : top;
  const lead: ChartCandle[] = [];
  let p = near - dir * 12;
  for (let i = 0; i < 4; i++) {
    const c = p + dir * 2.5;
    lead.push({ o: round(p), c: round(c), h: round(Math.max(p, c) + 0.6), l: round(Math.min(p, c) - 0.6) });
    p = c;
  }
  let prev = lead[lead.length - 1].c;
  const test = bars.map((b) => {
    const o = prev;
    prev = b.c;
    return { o: round(o), c: b.c, h: round(Math.max(b.h, o, b.c)), l: round(Math.min(b.l, o, b.c)) };
  });
  return [...lead, ...test];
}

const classifyChart = template({
  id: 'sr-classify-chart',
  lessonId: 'support-resistance',
  objectiveId: 'classify-reaction',
  format: 'multiple-choice',
  difficulties: [2, 3],
  generate(rng, difficulty) {
    const { side, bottom, top, outcome, bars } = classifyBase(rng);
    const candles = toCandles(side, top, bottom, bars);
    const o = classifyOptions(outcome);
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `The shaded band is a ${side} zone. Judging the last four candles by their closes, what did price do there?`,
        chart: {
          synthetic: true,
          caption: `A ${side} zone and the candles that reached it.`,
          candles,
          annotations: [{ kind: 'zone', top, bottom, from: 0, to: candles.length - 1, label: side === 'support' ? 'Support' : 'Resistance', tone: side }],
        },
        explanation: `Closes decide, not wicks: ${OUTCOME_WHY[outcome]}.`,
        data: { side, bottom, top, bars },
      },
      o.correct,
      o.wrong,
    );
  },
  solve(q) {
    const { side, bottom, top, bars } = q.data as { side: Side; bottom: number; top: number; bars: Bar[] };
    return keyOf(q, outcomeAt(side, top, bottom, bars));
  },
});

interface ZoneFacts {
  label: string;
  touches: number;
  barsAgo: number;
  movePct: number;
}

/** The zone that is at least as good on every criterion and better on one; null if none dominates. */
export function dominantZone(zones: ZoneFacts[]): string | null {
  for (const z of zones) {
    const others = zones.filter((o) => o !== z);
    const beatsAll = others.every((o) => z.touches >= o.touches && z.barsAgo <= o.barsAgo && z.movePct >= o.movePct && (z.touches > o.touches || z.barsAgo < o.barsAgo || z.movePct > o.movePct));
    if (beatsAll) return z.label;
  }
  return null;
}

const evaluateZone = template({
  id: 'sr-evaluate-zone',
  lessonId: 'support-resistance',
  objectiveId: 'evaluate-zone',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const best: ZoneFacts = { label: 'Zone A', touches: rng.int(3, 4), barsAgo: rng.int(3, 12), movePct: rng.real(2.5, 4.5, 1) };
      const weaker = (label: string): ZoneFacts => ({
        label,
        touches: Math.max(1, best.touches - rng.int(difficulty === 3 ? 0 : 1, 2)),
        barsAgo: best.barsAgo + rng.int(difficulty === 3 ? 0 : 10, 80),
        movePct: round(Math.max(0.3, best.movePct - rng.real(difficulty === 3 ? 0 : 0.8, 2)), 1),
      });
      const zones = [best, weaker('Zone B'), weaker('Zone C')];
      // Shuffle the labels so the strongest zone is not always A.
      const labels = rng.shuffle(['Zone A', 'Zone B', 'Zone C']);
      zones.forEach((z, i) => (z.label = labels[i]));
      const winner = dominantZone(zones);
      if (!winner) continue;
      const sorted = [...zones].sort((a, b) => a.label.localeCompare(b.label));
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'Three support zones on the same daily chart are described below. Using the lesson’s criteria, which zone has the strongest evidence behind it?',
          scenario: sorted.map((z) => `${z.label}: ${z.touches} touch${z.touches === 1 ? '' : 'es'}, last reaction ${z.barsAgo} bars ago, average move away ${z.movePct.toFixed(1)}%`).join('. ') + '.',
          explanation: `${winner} has at least as many touches, the most recent reaction and at least as strong a move away as each of the others.`,
          data: { zones: sorted },
        },
        { text: winner, explanation: 'Correct: it is at least as strong on every criterion and stronger on at least one.' },
        sorted
          .filter((z) => z.label !== winner)
          .map((z) => ({
            text: z.label,
            explanation: z.touches < 2 ? `${z.label} has a single touch, which is not enough to call it a zone.` : `${z.label} is weaker than ${winner} on touches, recency or reaction strength, and stronger on none.`,
          })),
      );
    }
  },
  solve(q) {
    return keyOf(q, dominantZone((q.data as { zones: ZoneFacts[] }).zones) ?? '');
  },
});

const roleReversal = template({
  id: 'sr-role-reversal',
  lessonId: 'support-resistance',
  objectiveId: 'role-reversal',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const wasSide = rng.pick<Side>(['support', 'resistance']);
    const bottom = rng.int(300, 2500);
    const top = round(bottom + rng.real(3, 9));
    const nowSide: Side = wasSide === 'resistance' ? 'support' : 'resistance';
    const brokeWord = wasSide === 'resistance' ? 'closed above' : 'closed below';
    const fromWord = wasSide === 'resistance' ? 'from above' : 'from below';
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `A ${wasSide} zone at ${band(bottom, top)} was broken: price ${brokeWord} it and later closes stayed there. Price now comes back to the zone ${fromWord}. How does the lesson describe the zone now?`,
        explanation: `After a breakout, a former ${wasSide} zone often acts as ${nowSide} when price returns from the other side. The return is called a retest.`,
        data: { wasSide },
      },
      { text: `A possible ${nowSide} zone: role reversal, and the return is a retest`, explanation: 'Correct: a broken zone can act from the other side.' },
      [
        { text: `Still a ${wasSide} zone, unchanged`, explanation: `Price is now on the other side, so the zone is approached ${fromWord}; the lesson describes it as possibly acting as ${nowSide}.` },
        { text: 'A false breakout', explanation: 'A false breakout needs a close back inside soon after the break. Here later closes held beyond the zone.' },
        { text: 'No longer a zone at all', explanation: 'A broken zone is still a price area that mattered; the lesson describes how it can act from the other side.' },
      ],
    );
  },
  solve(q) {
    const wasSide = (q.data as { wasSide: Side }).wasSide;
    return keyOf(q, `A possible ${wasSide === 'resistance' ? 'support' : 'resistance'} zone: role reversal, and the return is a retest`);
  },
});

const SR_STATEMENTS: Array<{ s: string; t: boolean; why: string }> = [
  { s: 'A wick through a resistance zone, with the close back below it, is a breakout.', t: false, why: 'Breakouts are judged on closes. A wick through with a close back below is a reaction.' },
  { s: 'Whether a break was a breakout or a false breakout is only known after later candles close.', t: true, why: 'A false breakout is a close beyond the zone followed by a return inside, so it needs later closes.' },
  { s: 'A close beyond a zone followed within a few candles by a close back inside it is a false breakout.', t: true, why: 'That is the lesson’s definition: the close beyond did not hold.' },
  { s: 'A breakout needs the candles after the break to keep closing beyond the zone.', t: true, why: 'A breakout is a close beyond the zone that holds.' },
  { s: 'When price reaches a zone and closes back on the side it came from, the lesson calls it a breakout.', t: false, why: 'Closing back on the original side is a reaction (a rejection), not a breakout.' },
]

const srStatements = template({
  id: 'sr-statements-tf',
  lessonId: 'support-resistance',
  objectiveId: 'classify-reaction',
  format: 'true-false',
  difficulties: [1],
  generate(rng, difficulty) {
    const item = rng.pick(SR_STATEMENTS);
    return trueFalse({ templateId: this.id, objectiveId: this.objectiveId, difficulty, prompt: `True or false: ${item.s}`, explanation: item.why, data: { s: item.s } }, item.t, item.why);
  },
  solve(q) {
    return SR_STATEMENTS.find((x) => x.s === (q.data as { s: string }).s)!.t ? 'true' : 'false';
  },
});

export const SUPPORT_RESISTANCE_TEMPLATES: QuestionTemplate[] = [identifyZone, classifyText, classifyChart, evaluateZone, roleReversal, srStatements];
