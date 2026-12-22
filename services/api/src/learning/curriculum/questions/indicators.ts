import { num, round } from '../rng';
import type { QuestionTemplate } from '../types';
import { keyOf, mcq, numeric, template } from './helpers';

/** Indicators: RSI readings, MACD histogram, true range and ATR distances. */

type RsiZone = 'Above 70: conventionally called overbought' | 'Below 30: conventionally called oversold' | 'Between 30 and 70: neither label applies';

export function rsiZone(v: number): RsiZone {
  if (v > 70) return 'Above 70: conventionally called overbought';
  if (v < 30) return 'Below 30: conventionally called oversold';
  return 'Between 30 and 70: neither label applies';
}

const FORECAST_TRAP = 'A sign that price will now reverse';

const rsiQ = template({
  id: 'in-rsi',
  lessonId: 'indicators-core',
  objectiveId: 'read-rsi',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const band = rng.pick(['high', 'low', 'mid'] as const);
    const value = band === 'high' ? rng.real(71, 92, 1) : band === 'low' ? rng.real(8, 29, 1) : rng.real(34, 66, 1);
    const context = difficulty === 3 && band !== 'mid' ? ` The index has been in a strong ${band === 'high' ? 'uptrend' : 'downtrend'} for several weeks.` : '';
    const zone = rsiZone(value);
    const all: RsiZone[] = ['Above 70: conventionally called overbought', 'Below 30: conventionally called oversold', 'Between 30 and 70: neither label applies'];
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `The 14-period RSI reads ${num(value, 1)}.${context} Which description matches the lesson?`,
        explanation: `${num(value, 1)} is ${zone.split(':')[0].toLowerCase()}. The labels describe the recent balance of gains and losses; in a strong trend RSI can stay beyond 70 or 30 for a long time, so they are not turning points.`,
        data: { value },
      },
      { text: zone, explanation: 'Correct.' },
      [
        ...all.filter((z) => z !== zone).map((z) => ({ text: z, explanation: `The reading is ${num(value, 1)}; compare it with 30 and 70.` })),
        { text: FORECAST_TRAP, explanation: 'RSI describes past gains against past losses. The lesson is explicit that its readings are not turning points.' },
      ],
    );
  },
  solve(q) {
    return keyOf(q, rsiZone((q.data as { value: number }).value));
  },
});

const macdQ = template({
  id: 'in-macd-histogram',
  lessonId: 'indicators-core',
  objectiveId: 'read-macd',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const signal = rng.real(-15, 15, 2);
      if (difficulty === 3) {
        const ema12 = rng.real(500, 3000, 2);
        const ema26 = round(ema12 - rng.real(-20, 20, 2));
        const macd = round(ema12 - ema26);
        const answer = round(macd - signal);
        if (Math.abs(answer) < 0.2 || Math.abs(macd) < 0.2) continue;
        return numeric(
          {
            templateId: this.id,
            objectiveId: this.objectiveId,
            difficulty,
            prompt: 'What is the MACD histogram value?',
            scenario: `EMA12 = ${num(ema12)}. EMA26 = ${num(ema26)}. Signal line = ${num(signal)}.`,
            explanation: `MACD = EMA12 − EMA26 = ${num(macd)}. Histogram = MACD − signal = ${num(macd)} − (${num(signal)}) = ${num(answer)}.`,
            data: { ema12, ema26, signal },
          },
          answer,
          0.011,
          undefined,
          [
            { value: macd, explanation: 'That is the MACD line; the histogram subtracts the signal line from it.' },
            { value: round(signal - macd), explanation: 'The histogram is MACD minus signal, not signal minus MACD.' },
          ],
        );
      }
      const macd = rng.real(-15, 15, 2);
      const answer = round(macd - signal);
      if (Math.abs(answer) < 0.2) continue;
      return numeric(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'What is the MACD histogram value?',
          scenario: `MACD line = ${num(macd)}. Signal line = ${num(signal)}.`,
          explanation: `Histogram = MACD − signal = ${num(macd)} − (${num(signal)}) = ${num(answer)}. It is ${answer > 0 ? 'positive because MACD is above' : 'negative because MACD is below'} its signal line.`,
          data: { macd, signal },
        },
        answer,
        0.011,
        undefined,
        [
          { value: round(signal - macd), explanation: 'The histogram is MACD minus signal, not signal minus MACD.' },
          { value: round(macd + signal), explanation: 'The histogram is the difference between the two lines, not their sum.' },
        ],
      );
    }
  },
  solve(q) {
    const d = q.data as { macd?: number; signal: number; ema12?: number; ema26?: number };
    const macd = d.macd ?? round((d.ema12 as number) - (d.ema26 as number));
    return round(macd - d.signal);
  },
});

export function trueRange(h: number, l: number, prevClose: number): number {
  return round(Math.max(h - l, Math.abs(h - prevClose), Math.abs(prevClose - l)));
}

const trueRangeQ = template({
  id: 'in-true-range',
  lessonId: 'indicators-core',
  objectiveId: 'use-atr',
  format: 'numeric',
  difficulties: [2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const prevClose = rng.real(200, 2500, 2);
      const gapUp = rng.next() < 0.5;
      const gap = difficulty === 3 ? rng.real(8, 30) : rng.real(0, 4);
      const l = round(gapUp ? prevClose + gap : prevClose - gap - rng.real(6, 18));
      const h = round(l + rng.real(4, 14));
      const answer = trueRange(h, l, prevClose);
      const hl = round(h - l);
      if (difficulty === 3 && Math.abs(answer - hl) < 1) continue;
      return numeric(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'What is the true range of this candle?',
          scenario: `Previous close ${num(prevClose)}. This candle: high ${num(h)}, low ${num(l)}.`,
          explanation: `True range is the largest of high − low (${num(hl)}), |high − previous close| (${num(Math.abs(h - prevClose))}) and |previous close − low| (${num(Math.abs(prevClose - l))}): ${num(answer)}.`,
          data: { h, l, prevClose },
        },
        answer,
        0.011,
        undefined,
        [{ value: hl, explanation: 'High minus low ignores the gap from the previous close; true range includes it.' }],
      );
    }
  },
  solve(q) {
    const { h, l, prevClose } = q.data as { h: number; l: number; prevClose: number };
    return trueRange(h, l, prevClose);
  },
});

const atrDistance = template({
  id: 'in-atr-distance',
  lessonId: 'indicators-core',
  objectiveId: 'use-atr',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const atr = rng.real(4, 60, 1);
    if (difficulty === 1 || rng.next() < 0.5) {
      const k = rng.pick([1, 1.5, 2, 2.5]);
      const ref = rng.real(300, 3000, 1);
      const answer = round(ref - k * atr, 1);
      return numeric(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: `What price sits ${k} ATR below the reference price?`,
          scenario: `Reference price ${num(ref, 1)}. ATR(14) ${num(atr, 1)}.`,
          explanation: `${k} × ${num(atr, 1)} = ${num(k * atr, 1)}, and ${num(ref, 1)} − ${num(k * atr, 1)} = ${num(answer, 1)}.`,
          data: { mode: 'level', atr, k, ref },
        },
        answer,
        0.06,
        undefined,
        [
          { value: round(ref - atr, 1), explanation: `That is one ATR below; multiply the ATR by ${k} first.` },
          { value: round(ref + k * atr, 1), explanation: 'That is above the reference price; the question asks for below.' },
        ],
      );
    }
    const multiple = rng.pick([0.5, 1.5, 2, 3]);
    const distance = round(multiple * atr, 1);
    const answer = round(distance / atr, 2);
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: 'How many ATRs is this distance? Give two decimal places.',
        scenario: `A move of ${num(distance, 1)} points. ATR(14) ${num(atr, 1)}.`,
        explanation: `Distance in ATR = ${num(distance, 1)} ÷ ${num(atr, 1)} = ${num(answer)}.`,
        data: { mode: 'multiple', atr, distance },
      },
      answer,
      0.011,
      'ATR',
      [{ value: round(atr / distance, 2), explanation: 'Divide the distance by the ATR, not the ATR by the distance.' }],
    );
  },
  solve(q) {
    const d = q.data as { mode: 'level' | 'multiple'; atr: number; k?: number; ref?: number; distance?: number };
    return d.mode === 'level' ? round((d.ref as number) - (d.k as number) * d.atr, 1) : round((d.distance as number) / d.atr, 2);
  },
});

export const INDICATOR_TEMPLATES: QuestionTemplate[] = [rsiQ, macdQ, trueRangeQ, atrDistance];
