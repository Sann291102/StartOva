import { describe, expect, it, vi } from 'vitest';
import { ModelCallError, chatModel, type ChatMessage, type CompletionRequest, type CompletionResponse } from '@startova/ai-core';
import { AiQuotaExceededException } from '../../ai-usage/ai-quota.exception';
import type { AiReservation, AiUsageService } from '../../ai-usage/ai-usage.service';
import { ComplianceGate } from '../compliance/compliance.gate';
import type { ConversationService } from '../conversation/conversation.service';
import type { MarketContextService, MarketEvidence } from '../market/market-context.service';
import type { PersonaService } from '../persona/persona.service';
import { OrchestratorService } from './orchestrator.service';

/**
 * How a Tara turn spends the daily AI allowance (owner decisions D4 to D7).
 * The allowance service itself is tested against Postgres in
 * `ai-usage.db.spec.ts`; this pins only the orchestrator's side of the
 * contract: when it reserves, what it settles, and what it refuses.
 */

const evidence: MarketEvidence = {
  quotes: [],
  indices: [],
  unresolved: [],
  provenance: {
    feeds: ['simulated'],
    live: false,
    stale: false,
    asOf: new Date().toISOString(),
    staleSeconds: 0,
    marketStatus: 'closed',
    caveat: 'TEST DATA',
  },
};

function setup(opts: {
  completions: CompletionResponse[];
  tokenBudget?: number;
  refuse?: boolean;
  noLlm?: boolean;
  tools?: boolean;
}) {
  const appended: string[] = [];
  const settled: Array<{ tokens: number; modelCalled: boolean }> = [];
  const reservation: AiReservation = {
    userId: 'u-1',
    surface: 'tara',
    periodKey: '2026-12-22',
    tokenBudget: opts.tokenBudget ?? 40_000,
    exempt: false,
    settled: false,
  };
  const usage = {
    reserve: vi.fn(async () => {
      if (opts.refuse) {
        throw new AiQuotaExceededException({ metric: 'requests', limit: 5, used: 5, resetsAt: '2026-12-22T18:30:00.000Z' });
      }
      return reservation;
    }),
    settle: vi.fn(async (_r: AiReservation, outcome: { tokens: number; modelCalled: boolean }) => {
      settled.push({ ...outcome });
    }),
  } as unknown as AiUsageService;

  const persona = { nameFor: vi.fn(async () => 'Tara') } as unknown as PersonaService;
  const conversations = {
    recentTurns: vi.fn(async () => []),
    append: vi.fn(async (_u: string, m: { role: string }) => {
      appended.push(m.role);
      return { id: 'm', conversationId: 'c' };
    }),
  } as unknown as ConversationService;
  const market = { gather: vi.fn(async () => evidence) } as unknown as MarketContextService;
  const tools = opts.tools
    ? {
        createContext: vi.fn(() => ({ userId: 'u-1', requestedActions: [], traces: [] })),
        specs: vi.fn(() => [{ name: 'get_quote', description: 'q', inputSchema: { type: 'object' } }]),
        invoke: vi.fn(async () => ({ ok: true })),
      }
    : undefined;

  const svc = new OrchestratorService(
    persona,
    conversations,
    market,
    new ComplianceGate(),
    tools as never,
    undefined,
    usage,
  );
  const queue = [...opts.completions];
  const complete = vi.fn(async () => {
    const next = queue.shift();
    if (!next) throw new Error('no more completions');
    return next;
  });
  const fakeLlm = { name: 'fake', complete };
  (svc as unknown as { llmOrNull: () => unknown }).llmOrNull = () => (opts.noLlm ? null : fakeLlm);
  (svc as unknown as { providers: unknown }).providers = {
    getAllLlms: () => (opts.noLlm ? [] : [fakeLlm]),
    completeWithFallback: complete,
  };
  return { svc, usage, settled, appended, complete };
}

const answer = (text: string, inputTokens: number, outputTokens: number): CompletionResponse => ({
  text,
  toolCalls: [],
  usage: { inputTokens, outputTokens },
  stopReason: 'end',
  servedBy: { provider: 'fake', model: 'b' },
});

const toolRound = (inputTokens: number, outputTokens: number): CompletionResponse => ({
  text: '',
  toolCalls: [{ id: 't1', name: 'get_quote', arguments: '{"symbol":"NIFTY"}' }],
  usage: { inputTokens, outputTokens },
  stopReason: 'tool_use',
  servedBy: { provider: 'fake', model: 'b' },
});

describe('Tara and the daily AI allowance', () => {
  it('a model-backed turn reserves one request and settles the tokens of every round', async () => {
    const { svc, usage, settled } = setup({
      tools: true,
      completions: [toolRound(800, 40), answer('NIFTY closed flat on mixed breadth.', 1200, 90)],
    });
    const res = await svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?' });
    expect(res.reply).toContain('NIFTY closed flat');
    expect(usage.reserve).toHaveBeenCalledTimes(1);
    expect(settled).toEqual([{ tokens: 800 + 40 + 1200 + 90, modelCalled: true }]);
  });

  it('deterministic answers (capability, refusal) never touch the allowance', async () => {
    const { svc, usage } = setup({ completions: [] });
    await svc.ask({ userId: 'u-1', text: 'What can you do?' });
    await svc.ask({ userId: 'u-1', text: 'Buy 50 lots of NIFTY for me' });
    expect(usage.reserve).not.toHaveBeenCalled();
    expect(usage.settle).not.toHaveBeenCalled();
  });

  it('with no model configured nothing is reserved (the degraded reply is free)', async () => {
    const { svc, usage } = setup({ noLlm: true, completions: [] });
    const res = await svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?' });
    expect(res.degraded).toBe(true);
    expect(usage.reserve).not.toHaveBeenCalled();
  });

  it('a refused turn throws 429 before anything is written to the thread', async () => {
    const { svc, appended, complete } = setup({ refuse: true, completions: [answer('x', 1, 1)] });
    await expect(svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?' })).rejects.toBeInstanceOf(AiQuotaExceededException);
    expect(appended).toEqual([]);
    expect(complete).not.toHaveBeenCalled();
  });

  it('a provider failure before any completion releases the request', async () => {
    const { svc, settled } = setup({ completions: [] }); // the fake throws on first call
    const res = await svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?' });
    expect(res.degraded).toBe(true);
    expect(settled).toEqual([{ tokens: 0, modelCalled: false }]);
  });

  it('stops calling the model once the turn has spent its token budget', async () => {
    const { svc, complete, settled } = setup({
      tools: true,
      tokenBudget: 1_000,
      completions: [toolRound(900, 200), toolRound(900, 200), answer('never reached', 1, 1)],
    });
    const res = await svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?' });
    expect(complete).toHaveBeenCalledTimes(1);
    expect(res.reply).toMatch(/processing budget/);
    expect(settled).toEqual([{ tokens: 1_100, modelCalled: true }]);
  });
});

describe('a model an admin chose', () => {
  const model = chatModel('claude-sonnet-5-6')!;
  const chosen = (complete: (r: CompletionRequest) => Promise<CompletionResponse>) => ({ model, llm: { name: 'anthropic', complete, healthCheck: async () => true } });

  it('answers alone: when it fails, the shared chain is not asked and the reason is said', async () => {
    const { svc, complete } = setup({ tools: true, completions: [answer('from another model', 1, 1)] });
    const res = await svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?', tellModel: true, chosen: chosen(async () => { throw new ModelCallError('anthropic completion failed: 402 x', 'no_credit', 402); }) });
    expect(complete).not.toHaveBeenCalled();
    expect(res.reply).toContain('Claude Sonnet 5.6 did not answer: the account has no credit left.');
    expect(res.degraded).toBe(true);
    expect(res.answeredBy).toBeUndefined();
  });

  it('gets its own turn back, and an answer to every call, also to those that were not run', async () => {
    const carry = { provider: 'anthropic', content: [{ type: 'thinking', thinking: '', signature: 's' }] };
    const calls = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, name: 'get_quote', arguments: '{}' }));
    const asked: ChatMessage[][] = [];
    const replies: CompletionResponse[] = [{ ...toolRound(800, 40), toolCalls: calls, carry }, { ...answer('NIFTY closed flat.', 1000, 100), servedBy: { provider: 'anthropic', model: 'claude-sonnet-5-6' } }];
    const { svc } = setup({ tools: true, completions: [] });
    const res = await svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?', tellModel: true, chosen: chosen(async (r) => { asked.push([...r.messages]); return replies.shift()!; }) });
    const second = asked[1]!, turn = second.find((m) => m.toolCalls)!;
    expect(turn.carry).toBe(carry);
    expect(second.filter((m) => m.role === 'tool').map((m) => m.toolCallId).sort()).toEqual(calls.map((c) => c.id).sort());
    expect(res.answeredBy).toMatchObject({ label: 'Claude Sonnet 5.6' });
    expect(res.answeredBy!.costUsd).toBeGreaterThan(0);
  });

  it('a customer is never told which model answered', async () => {
    const { svc } = setup({ completions: [answer('NIFTY closed flat.', 1000, 100)] });
    expect(await svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?' })).not.toHaveProperty('answeredBy');
  });
});
