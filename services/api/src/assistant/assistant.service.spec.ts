import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComplianceGate } from '../ai/compliance/compliance.gate';
import { AssistantApiService } from './assistant.service';

describe('AssistantApiService ComplianceGate coverage', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('blocks advisory copy in goal and strips steps', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        goal: 'Buy NIFTY now with stop loss 24000 and target 25000',
        steps: [{ describe: 'Open Trade', action: { type: 'navigate', href: '/trade' } }],
        needsAnalysis: false,
        unsupported: null,
        dropped: 0,
      }),
    })) as unknown as typeof fetch;

    const svc = new AssistantApiService(new ComplianceGate());
    const result = await svc.interpret('u-1', 'what should I trade?');

    expect(result.steps).toEqual([]);
    expect(result.unsupported).toBe(ComplianceGate.BLOCKED_REPLY);
    expect(result.dropped).toBe(1);
  });

  it('drops steps with advisory descriptions instead of keeping their actions executable', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        goal: 'Open the chart view',
        steps: [
          {
            describe: 'Buy RELIANCE now',
            action: { type: 'navigate', href: '/trade' },
          },
          {
            describe: 'Open the research page',
            action: { type: 'navigate', href: '/research' },
          },
        ],
        needsAnalysis: false,
        unsupported: null,
        dropped: 0,
        unexpectedField: 'should-not-pass-through',
      }),
    })) as unknown as typeof fetch;

    const svc = new AssistantApiService(new ComplianceGate());
    const result = await svc.interpret('u-1', 'open chart');

    expect(result.steps).toEqual([{ describe: 'Open the research page', action: { type: 'navigate', href: '/research' } }]);
    expect(result.dropped).toBe(1);
    expect(result.goal).toBe('Open the chart view');
    expect('unexpectedField' in result).toBe(false);
  });
});
