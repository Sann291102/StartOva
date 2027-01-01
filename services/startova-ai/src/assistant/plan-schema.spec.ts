import { describe, expect, it } from 'vitest';
import { parsePlan } from './plan-schema';

describe('parsePlan', () => {
  it('keeps a navigate step the vocabulary allows', () => {
    const plan = parsePlan(JSON.stringify({
      goal: 'Open markets',
      steps: [{ describe: 'Go to markets', action: { type: 'navigate', href: '/markets' } }],
    }));
    expect(plan.steps).toHaveLength(1);
    expect(plan.dropped).toBe(0);
    expect(plan.steps[0]?.action).toEqual({ type: 'navigate', href: '/markets' });
  });

  it('drops an order-shaped action and counts it', () => {
    const plan = parsePlan(JSON.stringify({
      goal: 'Buy',
      steps: [{ describe: 'Place it', action: { type: 'placeOrder', symbol: 'RELIANCE', qty: 1 } }],
    }));
    expect(plan.steps).toHaveLength(0);
    expect(plan.dropped).toBe(1);
  });

  it('drops a route the workspace does not have', () => {
    const plan = parsePlan(JSON.stringify({
      steps: [{ describe: 'Nope', action: { type: 'navigate', href: '/not-a-screen' } }],
    }));
    expect(plan.steps).toHaveLength(0);
    expect(plan.dropped).toBe(1);
  });

  it('reads JSON wrapped in a fence', () => {
    const plan = parsePlan('```json\n{"goal":"Quote","steps":[{"describe":"NIFTY","action":{"type":"quote","symbols":["nifty"]}}]}\n```');
    expect(plan.steps[0]?.action).toMatchObject({ type: 'quote', symbols: ['NIFTY'] });
  });
});
