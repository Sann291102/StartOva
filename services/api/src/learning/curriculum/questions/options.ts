import { inr, num, round } from '../rng';
import type { QuestionTemplate, Rng } from '../types';
import { keyOf, mcq, numeric, template } from './helpers';

/** Options fundamentals and Greeks. Scenarios are illustrative numbers, not quotes. */

type Kind = 'call' | 'put';

export function intrinsic(kind: Kind, spot: number, strike: number): number {
  return round(kind === 'call' ? Math.max(spot - strike, 0) : Math.max(strike - spot, 0));
}

function strikeAndSpot(rng: Rng) {
  const strike = rng.int(40, 500) * 50;
  const spot = round(strike + rng.real(-300, 300, 1), 1);
  return { strike, spot };
}

const intrinsicQ = template({
  id: 'op-intrinsic',
  lessonId: 'options-basics',
  objectiveId: 'intrinsic-value',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const kind = rng.pick<Kind>(['call', 'put']);
      const { strike, spot } = strikeAndSpot(rng);
      const answer = intrinsic(kind, spot, strike);
      // Difficulty 1 keeps to options with intrinsic value; higher levels include out-of-the-money ones.
      if (difficulty === 1 && answer === 0) continue;
      if (Math.abs(spot - strike) < 5) continue;
      const premium = round(answer + rng.real(5, 80, 1), 1);
      return numeric(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: `What is the intrinsic value of this ${kind}, per unit?`,
          scenario: `Underlying at ${num(spot, 1)}. Strike ${num(strike, 0)}. Premium ${num(premium, 1)}.`,
          explanation: `${kind === 'call' ? 'Call intrinsic = max(spot − strike, 0)' : 'Put intrinsic = max(strike − spot, 0)'} = max(${kind === 'call' ? `${num(spot, 1)} − ${num(strike, 0)}` : `${num(strike, 0)} − ${num(spot, 1)}`}, 0) = ${num(answer, 1)}.`,
          data: { kind, spot, strike, premium },
        },
        answer,
        0.05,
        undefined,
        [
          { value: round(Math.abs(spot - strike)), explanation: `That uses the ${kind === 'call' ? 'put' : 'call'} formula, or ignores the floor at zero.` },
          { value: premium, explanation: 'That is the premium. Intrinsic value is only the part the option would be worth if exercised now.' },
        ],
      );
    }
  },
  solve(q) {
    const { kind, spot, strike } = q.data as { kind: Kind; spot: number; strike: number };
    return intrinsic(kind, spot, strike);
  },
});

type Moneyness = 'In the money' | 'At the money' | 'Out of the money';

export function moneyness(kind: Kind, spot: number, strike: number, atmBand: number): Moneyness {
  if (Math.abs(spot - strike) <= atmBand) return 'At the money';
  return intrinsic(kind, spot, strike) > 0 ? 'In the money' : 'Out of the money';
}

const moneynessQ = template({
  id: 'op-moneyness',
  lessonId: 'options-basics',
  objectiveId: 'moneyness',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const atmBand = 10;
    for (;;) {
      const kind = rng.pick<Kind>(['call', 'put']);
      const { strike, spot } = strikeAndSpot(rng);
      const d = Math.abs(spot - strike);
      if (d > atmBand && d < 40) continue; // keep every case clear of the boundary
      if (difficulty === 1 && d <= atmBand) continue;
      const m = moneyness(kind, spot, strike, atmBand);
      const premium = round(intrinsic(kind, spot, strike) + rng.real(difficulty === 3 ? 150 : 5, difficulty === 3 ? 400 : 60, 1), 1);
      const all: Moneyness[] = ['In the money', 'At the money', 'Out of the money'];
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: `How is this ${kind} described?`,
          scenario: `Underlying at ${num(spot, 1)}. Strike ${num(strike, 0)}. Premium ${num(premium, 1)}. Treat an option within ${atmBand} points of its strike as at the money.`,
          explanation:
            m === 'At the money'
              ? `The underlying is within ${atmBand} points of the strike.`
              : `${kind === 'call' ? 'A call has intrinsic value when spot is above the strike' : 'A put has intrinsic value when spot is below the strike'}; here it ${m === 'In the money' ? 'does' : 'does not'}. The premium does not decide moneyness.`,
          data: { kind, spot, strike, atmBand },
        },
        { text: m, explanation: 'Correct.' },
        all.filter((x) => x !== m).map((x) => ({ text: x, explanation: x === 'At the money' ? `The underlying is more than ${atmBand} points from the strike.` : `Check intrinsic value: ${kind === 'call' ? 'spot − strike' : 'strike − spot'} decides it, not the size of the premium.` })),
      );
    }
  },
  solve(q) {
    const { kind, spot, strike, atmBand } = q.data as { kind: Kind; spot: number; strike: number; atmBand: number };
    return keyOf(q, moneyness(kind, spot, strike, atmBand));
  },
});

const timeValue = template({
  id: 'op-time-value',
  lessonId: 'options-basics',
  objectiveId: 'time-value',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const kind = rng.pick<Kind>(['call', 'put']);
      const { strike, spot } = strikeAndSpot(rng);
      const iv = intrinsic(kind, spot, strike);
      if (difficulty === 1 && iv === 0) continue;
      const premium = round(iv + rng.real(4, 90, 1), 1);
      const answer = round(premium - iv);
      return numeric(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: `How much of this ${kind}’s premium is time value?`,
          scenario: `Underlying at ${num(spot, 1)}. Strike ${num(strike, 0)}. Premium ${num(premium, 1)}.`,
          explanation: `Intrinsic value is ${num(iv, 1)}, so time value = premium − intrinsic = ${num(premium, 1)} − ${num(iv, 1)} = ${num(answer, 1)}.`,
          data: { kind, spot, strike, premium },
        },
        answer,
        0.05,
        undefined,
        [
          { value: premium, explanation: 'That treats the whole premium as time value; subtract the intrinsic value first.' },
          { value: iv, explanation: 'That is the intrinsic value, the other part of the premium.' },
          { value: round(premium - Math.abs(spot - strike)), explanation: `That subtracts the ${kind === 'call' ? 'put' : 'call'}-style difference; intrinsic value is never below zero.` },
        ],
      );
    }
  },
  solve(q) {
    const { kind, spot, strike, premium } = q.data as { kind: Kind; spot: number; strike: number; premium: number };
    return round(premium - intrinsic(kind, spot, strike));
  },
});

const buyerMaxLoss = template({
  id: 'op-buyer-max-loss',
  lessonId: 'options-basics',
  objectiveId: 'buyer-max-loss',
  format: 'numeric',
  difficulties: [1, 2],
  generate(rng, difficulty) {
    const kind = rng.pick<Kind>(['call', 'put']);
    const lot = rng.pick([15, 25, 30, 50, 75, 100]);
    const premium = rng.real(5, 250, 1);
    const strike = rng.int(40, 500) * 50;
    const answer = round(premium * lot);
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `What is the most the buyer of one lot of this ${kind} can lose, in rupees?`,
        scenario: `Strike ${num(strike, 0)}. Premium ${num(premium, 1)} per unit. Lot size ${lot}.`,
        explanation: `A buyer can lose at most the premium paid: ${num(premium, 1)} × ${lot} = ${inr(answer, answer % 1 ? 2 : 0)}.`,
        data: { kind, lot, premium, strike },
      },
      answer,
      0.5,
      '₹',
      [
        { value: premium, explanation: 'That is the premium per unit; multiply by the lot size.' },
        { value: strike * lot, explanation: 'The buyer pays the premium, not the strike; the most they can lose is the premium paid.' },
      ],
    );
  },
  solve(q) {
    const { lot, premium } = q.data as { lot: number; premium: number };
    return round(premium * lot);
  },
});

const deltaQ = template({
  id: 'og-delta',
  lessonId: 'options-greeks',
  objectiveId: 'delta-estimate',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const kind = difficulty === 1 ? 'call' : rng.pick<Kind>(['call', 'put']);
    const absDelta = rng.pick([0.2, 0.3, 0.4, 0.5, 0.6, 0.7]);
    const delta = kind === 'call' ? absDelta : -absDelta;
    const move = rng.pick([10, 20, 25, 40, 50]) * (difficulty === 3 && rng.next() < 0.5 ? -1 : 1);
    const premium = rng.real(60, 300, 1);
    const answer = round(premium + delta * move, 1);
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `Using delta alone, what is the approximate new premium of this ${kind}?`,
        scenario: `Premium ${num(premium, 1)}. Delta ${delta}. The underlying ${move > 0 ? 'rises' : 'falls'} ${Math.abs(move)} points, all else equal.`,
        explanation: `Change ≈ delta × move = ${delta} × ${move} = ${num(delta * move, 1)}, so the premium is about ${num(premium, 1)} ${delta * move >= 0 ? '+' : '−'} ${num(Math.abs(delta * move), 1)} = ${num(answer, 1)}.`,
        data: { kind, delta, move, premium },
      },
      answer,
      0.06,
      undefined,
      [
        { value: round(premium - delta * move, 1), explanation: kind === 'put' ? 'Put deltas are negative: the premium moves against the underlying.' : 'A call’s premium moves with the underlying when delta is positive.' },
        { value: round(premium + move, 1), explanation: 'That moves the premium point for point; delta scales the move.' },
      ],
    );
  },
  solve(q) {
    const { delta, move, premium } = q.data as { delta: number; move: number; premium: number };
    return round(premium + delta * move, 1);
  },
});

const thetaQ = template({
  id: 'og-theta',
  lessonId: 'options-greeks',
  objectiveId: 'theta-decay',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const theta = -rng.pick([1.5, 2, 2.5, 3, 4, 5.5]);
    const days = difficulty === 1 ? 1 : rng.int(2, 5);
    const premium = rng.real(40, 220, 1);
    const answer = round(premium + theta * days, 1);
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `Using theta alone, what is the approximate premium after ${days} day${days > 1 ? 's' : ''}, with the underlying and implied volatility unchanged?`,
        scenario: `Premium ${num(premium, 1)}. Theta ${theta} per day.`,
        explanation: `Decay ≈ theta × days = ${theta} × ${days} = ${num(theta * days, 1)}, so about ${num(premium, 1)} − ${num(-theta * days, 1)} = ${num(answer, 1)}.`,
        data: { theta, days, premium },
      },
      answer,
      0.06,
      undefined,
      [
        { value: round(premium + theta, 1), explanation: `That applies one day of decay; theta is per day, so multiply by ${days}.` },
        { value: round(premium - theta * days, 1), explanation: 'Theta is a loss for the buyer: time passing lowers the premium.' },
      ],
    );
  },
  solve(q) {
    const { theta, days, premium } = q.data as { theta: number; days: number; premium: number };
    return round(premium + theta * days, 1);
  },
});

type IvEffect = 'Both premiums rise' | 'Both premiums fall' | 'The call rises and the put falls' | 'The call falls and the put rises';

const ivQ = template({
  id: 'og-iv',
  lessonId: 'options-greeks',
  objectiveId: 'iv-effect',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const up = rng.next() < 0.5;
    const from = rng.int(12, 30);
    const to = up ? from + rng.int(3, 12) : Math.max(5, from - rng.int(3, 10));
    const event = difficulty >= 2 && !up ? ' after a scheduled results announcement' : '';
    const answer: IvEffect = up ? 'Both premiums rise' : 'Both premiums fall';
    const all: IvEffect[] = ['Both premiums rise', 'Both premiums fall', 'The call rises and the put falls', 'The call falls and the put rises'];
    return mcq(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `Implied volatility on an index moves from ${from}% to ${to}%${event}, while the index itself is unchanged. What happens to the premiums of a call and a put at the same strike, all else equal?`,
        explanation: up ? 'Higher implied volatility means higher premiums for both calls and puts.' : `Lower implied volatility lowers both premiums${event ? '; after an expected event this is called IV crush' : ''}.`,
        data: { up },
      },
      { text: answer, explanation: 'Correct: implied volatility moves call and put premiums in the same direction.' },
      all.filter((a) => a !== answer).map((a) => ({ text: a, explanation: a.startsWith('The call') ? 'Implied volatility is not directional: it raises or lowers calls and puts together.' : `Implied volatility ${up ? 'rose' : 'fell'}, so premiums ${up ? 'rise' : 'fall'}.` })),
    );
  },
  solve(q) {
    return keyOf(q, (q.data as { up: boolean }).up ? 'Both premiums rise' : 'Both premiums fall');
  },
});

export const OPTIONS_TEMPLATES: QuestionTemplate[] = [intrinsicQ, moneynessQ, timeValue, buyerMaxLoss, deltaQ, thetaQ, ivQ];
