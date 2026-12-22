import { inr, num, round } from '../rng';
import type { QuestionTemplate } from '../types';
import { keyOf, mcq, numeric, template, trueFalse } from './helpers';

/** Risk management: position size, R multiples, maximum loss, expectancy, drawdown, streaks. */

export function positionSize(capital: number, riskPct: number, stop: number): number {
  return Math.floor((capital * riskPct) / 100 / stop);
}

const positionSizeQ = template({
  id: 'rk-position-size',
  lessonId: 'risk-basics',
  objectiveId: 'position-size',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const capital = rng.pick([100000, 200000, 250000, 500000, 1000000]);
      const riskPct = difficulty === 1 ? 1 : rng.pick([0.5, 1, 1.5, 2]);
      const price = rng.int(150, 3000);
      const stop = difficulty === 3 ? rng.real(3, 40, 1) : rng.pick([2, 4, 5, 8, 10, 20, 25]);
      const answer = positionSize(capital, riskPct, stop);
      const atRisk = (capital * riskPct) / 100;
      const byPrice = Math.floor(atRisk / price);
      const noPct = Math.floor((capital * riskPct) / stop);
      if (answer < 1 || byPrice === answer || noPct === answer) continue;
      return numeric(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'How many shares does this position size come to? Round down to whole shares.',
          scenario: `Capital ${inr(capital)}. Risk per trade ${riskPct}%. Reference price ${inr(price)}. The idea is considered wrong ${num(stop, stop % 1 ? 1 : 0)} rupees below the reference price.`,
          explanation: `Amount at risk = ${inr(capital)} × ${riskPct}% = ${inr(atRisk)}. Size = ${inr(atRisk)} ÷ ${num(stop, stop % 1 ? 1 : 0)} per share = ${answer} shares (rounded down).`,
          data: { capital, riskPct, price, stop },
        },
        answer,
        0.5,
        'shares',
        [
          { value: byPrice, explanation: 'That divides the amount at risk by the share price; size comes from dividing by the stop distance.' },
          { value: noPct, explanation: `That forgets to convert the percentage: ${riskPct}% is ${riskPct / 100}.` },
        ],
      );
    }
  },
  solve(q) {
    const { capital, riskPct, stop } = q.data as { capital: number; riskPct: number; stop: number };
    return positionSize(capital, riskPct, stop);
  },
});

const sizeFollowsStop = template({
  id: 'rk-size-follows-stop',
  lessonId: 'risk-basics',
  objectiveId: 'position-size',
  format: 'multiple-choice',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const capital = rng.pick([200000, 300000, 500000, 800000, 1000000]);
      const riskPct = rng.pick([0.5, 1, 2]);
      const stop1 = rng.pick([4, 5, 8, 10]);
      const stop2 = stop1 * (difficulty === 1 ? 2 : rng.pick([1.5, 2, 2.5, 3]));
      const size1 = positionSize(capital, riskPct, stop1);
      const size2 = positionSize(capital, riskPct, stop2);
      const grown = Math.round((size1 * stop2) / stop1);
      if (size2 < 1 || size2 === size1 || grown === size2) continue;
      const atRisk = (capital * riskPct) / 100;
      return mcq(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: `With the same ${riskPct}% risk on ${inr(capital)}, the distance to the stop level widens from ${stop1} to ${num(stop2, stop2 % 1 ? 1 : 0)} rupees per share. What happens to the position size?`,
          scenario: `At the ${stop1}-rupee distance the size was ${size1} shares.`,
          explanation: `Amount at risk stays ${inr(atRisk)}. Size = ${inr(atRisk)} ÷ ${num(stop2, stop2 % 1 ? 1 : 0)} = ${size2} shares (rounded down): a wider stop means a smaller position.`,
          data: { capital, riskPct, stop1, stop2 },
        },
        { text: `It falls to ${size2} shares`, explanation: 'Correct: the amount at risk is fixed, so a wider stop needs fewer shares.' },
        [
          { text: `It stays at ${size1} shares`, explanation: `Keeping ${size1} shares with a wider stop would risk ${inr(size1 * stop2)}, more than the planned ${inr(atRisk)}.` },
          { text: `It rises to ${grown} shares`, explanation: 'That scales the size the wrong way: size is the amount at risk divided by the stop distance.' },
        ],
      );
    }
  },
  solve(q) {
    const { capital, riskPct, stop2 } = q.data as { capital: number; riskPct: number; stop2: number };
    return keyOf(q, `It falls to ${positionSize(capital, riskPct, stop2)} shares`);
  },
});

const rMultiple = template({
  id: 'rk-r-multiple',
  lessonId: 'risk-basics',
  objectiveId: 'risk-reward',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const ref = rng.int(200, 2500);
      const risk = rng.pick([5, 8, 10, 12, 15, 20]);
      const r = difficulty === 1 ? rng.pick([1, 2, 3, -1]) : rng.pick([0.5, 1.5, 2.5, -0.5, -1, 3, 1.25]);
      const close = round(ref + r * risk);
      const answer = round((close - ref) / risk, 2);
      const points = round(close - ref, 2);
      if (Math.abs(points - answer) < 0.05) continue;
      return numeric(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'What was this paper trade’s result in R?',
          scenario: `A long paper trade used reference price ${num(ref)} with the stop level ${num(ref - risk)}, so it risked ${risk} points per share. It was closed at ${num(close)}.`,
          explanation: `R is the amount at risk (${risk} points). The result was ${num(points)} points, which is ${num(points)} ÷ ${risk} = ${answer}R.`,
          data: { ref, risk, close },
        },
        answer,
        0.011,
        'R',
        [
          { value: points, explanation: 'That is the result in points; R divides it by the amount at risk.' },
          ...(answer !== 0 ? [{ value: round(risk / (close - ref), 2), explanation: 'That divides the risk by the result; R is the result divided by the risk.' }] : []),
        ],
      );
    }
  },
  solve(q) {
    const { ref, risk, close } = q.data as { ref: number; risk: number; close: number };
    return round((close - ref) / risk, 2);
  },
});

const maxLoss = template({
  id: 'rk-max-loss',
  lessonId: 'risk-basics',
  objectiveId: 'max-loss',
  format: 'numeric',
  difficulties: [1, 2],
  generate(rng, difficulty) {
    const shares = rng.int(10, 400);
    const price = rng.int(100, 2500);
    const stop = rng.pick([2, 3, 5, 7.5, 10, 12, 15]);
    const answer = round(shares * stop);
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: 'If price reaches the stop level, how much would this planned paper trade lose, in rupees (ignoring costs and gaps)?',
        scenario: `${shares} shares at a reference price of ${inr(price)}, with the stop level ${num(stop, stop % 1 ? 1 : 0)} rupees below it.`,
        explanation: `Planned loss = shares × stop distance = ${shares} × ${num(stop, stop % 1 ? 1 : 0)} = ${inr(answer, answer % 1 ? 2 : 0)}.`,
        data: { shares, price, stop },
      },
      answer,
      0.5,
      '₹',
      [
        { value: shares * price, explanation: 'That is the value of the whole position, not the loss at the stop.' },
        { value: stop, explanation: 'That is the loss per share; multiply it by the number of shares.' },
      ],
    );
  },
  solve(q) {
    const { shares, stop } = q.data as { shares: number; stop: number };
    return round(shares * stop);
  },
});

export function expectancy(winRate: number, avgWin: number, avgLoss: number): number {
  return round(winRate * avgWin - (1 - winRate) * avgLoss, 2);
}

const expectancyQ = template({
  id: 'rk-expectancy',
  lessonId: 'risk-advanced',
  objectiveId: 'expectancy',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    for (;;) {
      const winRate = rng.pick([0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6]);
      const avgWin = difficulty === 1 ? rng.pick([1, 2, 3]) : rng.pick([1.2, 1.5, 1.8, 2, 2.5, 3]);
      const avgLoss = difficulty === 3 ? rng.pick([0.8, 1, 1.2]) : 1;
      const answer = expectancy(winRate, avgWin, avgLoss);
      const forgotLosses = round(winRate * avgWin, 2);
      const fullLoss = round(winRate * avgWin - avgLoss, 2);
      if (forgotLosses === answer || fullLoss === answer) continue;
      return numeric(
        {
          templateId: this.id,
          objectiveId: this.objectiveId,
          difficulty,
          prompt: 'What is the expectancy per trade, in R?',
          scenario: `Win rate ${Math.round(winRate * 100)}%. The average win is +${avgWin}R and the average loss is −${avgLoss}R.`,
          explanation: `Expectancy = win rate × average win − loss rate × average loss = ${winRate} × ${avgWin} − ${round(1 - winRate, 2)} × ${avgLoss} = ${answer}R.`,
          data: { winRate, avgWin, avgLoss },
        },
        answer,
        0.011,
        'R',
        [
          { value: forgotLosses, explanation: 'That leaves out the losing trades: subtract loss rate × average loss.' },
          { value: fullLoss, explanation: 'The average loss must be weighted by the loss rate, not subtracted in full.' },
        ],
      );
    }
  },
  solve(q) {
    const { winRate, avgWin, avgLoss } = q.data as { winRate: number; avgWin: number; avgLoss: number };
    return expectancy(winRate, avgWin, avgLoss);
  },
});

export function recoveryPct(lossPct: number): number {
  return round((lossPct / (100 - lossPct)) * 100, 1);
}

const drawdown = template({
  id: 'rk-drawdown-recovery',
  lessonId: 'risk-advanced',
  objectiveId: 'drawdown-recovery',
  format: 'numeric',
  difficulties: [1, 2, 3],
  generate(rng, difficulty) {
    const loss = difficulty === 1 ? rng.pick([10, 20, 25, 50]) : rng.pick([10, 15, 20, 25, 30, 35, 40, 60]);
    const peak = rng.pick([100000, 150000, 200000, 250000, 400000, 500000, 750000, 1000000]);
    const trough = round(peak * (1 - loss / 100));
    const answer = recoveryPct(loss);
    // Higher difficulties give rupee values, so the loss percentage must be worked out first.
    const prompt =
      difficulty === 1
        ? `A paper account worth ${inr(peak)} falls ${loss}% from its peak. What percentage gain does it need to return to the peak? Give one decimal place.`
        : `A paper account falls from a peak of ${inr(peak)} to ${inr(trough)}. What percentage gain does it need to return to the peak? Give one decimal place.`;
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt,
        explanation: `${difficulty === 1 ? '' : `The loss is ${inr(peak - trough)} ÷ ${inr(peak)} = ${loss}%. `}Needed gain = L ÷ (100 − L) × 100% = ${loss} ÷ ${100 - loss} × 100% = ${answer}%.`,
        data: { loss, peak },
      },
      answer,
      0.11,
      '%',
      [{ value: loss, explanation: `A ${loss}% gain on the smaller balance is not enough: the base after the loss is only ${100 - loss}% of the peak.` }],
    );
  },
  solve(q) {
    return recoveryPct((q.data as { loss: number }).loss);
  },
});

export function streakPct(winRate: number, n: number): number {
  return round((1 - winRate) ** n * 100, 2);
}

const streak = template({
  id: 'rk-streak-probability',
  lessonId: 'risk-advanced',
  objectiveId: 'losing-streaks',
  format: 'numeric',
  difficulties: [2, 3],
  generate(rng, difficulty) {
    const winRate = rng.pick([0.4, 0.5, 0.6]);
    const n = rng.pick([3, 4, 5, 6]);
    const answer = streakPct(winRate, n);
    return numeric(
      {
        templateId: this.id,
        objectiveId: this.objectiveId,
        difficulty,
        prompt: `With a ${Math.round(winRate * 100)}% win rate and independent trades, what is the probability that the next ${n} trades are all losses? Give a percentage to two decimal places.`,
        explanation: `Each trade loses with probability ${round(1 - winRate, 2)}, so ${n} in a row is ${round(1 - winRate, 2)}^${n} = ${answer}%. Over hundreds of trades a run like this becomes likely, even with a positive expectancy.`,
        data: { winRate, n },
      },
      answer,
      0.06,
      '%',
      [
        { value: round((1 - winRate) * n * 100, 2), explanation: 'Probabilities of independent events multiply; they are not added up.' },
        { value: round(winRate ** n * 100, 2), explanation: 'That is the probability of a run of wins; use the loss rate for a losing run.' },
      ],
    );
  },
  solve(q) {
    const { winRate, n } = q.data as { winRate: number; n: number };
    return streakPct(winRate, n);
  },
});

const STREAK_STATEMENTS: Array<{ s: string; t: boolean; why: string }> = [
  { s: 'A method with a positive expectancy cannot have six losses in a row.', t: false, why: 'Runs of losses occur by chance even with a positive expectancy.' },
  { s: 'Keeping risk per trade small is what lets an account survive a run of losses.', t: true, why: 'A small fixed risk limits how much a streak takes from the account.' },
  { s: 'A run of losses always means a method has stopped working.', t: false, why: 'Streaks are expected by chance; one run does not prove anything about the method.' },
  { s: 'Over hundreds of trades, a run of five losses in a row is likely even at a 50% win rate.', t: true, why: 'About 3% at any given point, and the chances add up over many trades.' },
];

const streakStatements = template({
  id: 'rk-streak-tf',
  lessonId: 'risk-advanced',
  objectiveId: 'losing-streaks',
  format: 'true-false',
  difficulties: [1, 2],
  generate(rng, difficulty) {
    const item = rng.pick(STREAK_STATEMENTS);
    return trueFalse({ templateId: this.id, objectiveId: this.objectiveId, difficulty, prompt: `True or false: ${item.s}`, explanation: item.why, data: { s: item.s } }, item.t, item.why);
  },
  solve(q) {
    return STREAK_STATEMENTS.find((x) => x.s === (q.data as { s: string }).s)!.t ? 'true' : 'false';
  },
});

export const RISK_TEMPLATES: QuestionTemplate[] = [positionSizeQ, sizeFollowsStop, rMultiple, maxLoss, expectancyQ, drawdown, streak, streakStatements];
