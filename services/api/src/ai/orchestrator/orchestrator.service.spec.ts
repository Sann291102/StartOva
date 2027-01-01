import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage, CompletionResponse } from '@startova/ai-core';
import { ComplianceGate } from '../compliance/compliance.gate';
import type { ConversationService } from '../conversation/conversation.service';
import type { MarketContextService, MarketEvidence } from '../market/market-context.service';
import type { PersonaService } from '../persona/persona.service';
import { earlierTurn, OrchestratorService } from './orchestrator.service';

const emptyEvidence: MarketEvidence = {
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

function makeOrchestrator(completion: CompletionResponse) {
  const appended: Array<{ role: string; content: string }> = [];
  const callOrder: string[] = [];
  let capturedMessages: ChatMessage[] = [];

  const persona = {
    nameFor: vi.fn(async () => 'Tara'),
  } as unknown as PersonaService;

  const conversations = {
    recentTurns: vi.fn(async () => {
      callOrder.push('recentTurns');
      return [{ role: 'user', content: 'earlier question' }, { role: 'assistant', content: 'earlier reply' }];
    }),
    append: vi.fn(async (_userId: string, msg: { role: string; content: string }) => {
      callOrder.push(`append:${msg.role}`);
      appended.push(msg);
      return { id: `m-${appended.length}`, conversationId: 'conv-1' };
    }),
  } as unknown as ConversationService;

  const market = {
    gather: vi.fn(async () => emptyEvidence),
  } as unknown as MarketContextService;

  const compliance = new ComplianceGate();
  const svc = new OrchestratorService(persona, conversations, market, compliance);

  const fakeLlm = {
    name: 'fake',
    models: { fast: 'f', balanced: 'b', deep: 'd' },
    complete: vi.fn(),
    stream: async function* () {
      yield { type: 'done' as const };
    },
  };
  (svc as unknown as { llmOrNull: () => typeof fakeLlm }).llmOrNull = () => fakeLlm;
  (svc as unknown as { providers: { getAllLlms: () => (typeof fakeLlm)[]; completeWithFallback: (req: { messages: ChatMessage[] }) => Promise<CompletionResponse> } }).providers = {
    getAllLlms: () => [fakeLlm],
    completeWithFallback: vi.fn(async (req: { messages: ChatMessage[] }) => {
      capturedMessages = req.messages;
      return completion;
    }),
  };

  return {
    svc,
    callOrder,
    appended,
    getCapturedMessages: () => capturedMessages,
  };
}

describe('OrchestratorService', () => {
  it('loads recentTurns before appending the current user message so the prompt does not duplicate it', async () => {
    const { svc, callOrder, getCapturedMessages } = makeOrchestrator({
      text: 'NIFTY closed flat on mixed sector breadth.',
      toolCalls: [],
      usage: { inputTokens: 10, outputTokens: 10 },
      stopReason: 'end',
      servedBy: { provider: 'fake', model: 'b' },
    });

    const res = await svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?' });
    expect(callOrder.slice(0, 2)).toEqual(['recentTurns', 'append:user']);
    const userMsgs = getCapturedMessages().filter((m) => m.role === 'user');
    expect(userMsgs.map((m) => m.content)).toEqual(['earlier question', 'Why is NIFTY weak today?']);
    expect(res.degraded).toBeUndefined();
    expect(res.reply).toContain('NIFTY closed flat');
  });

  it('returns a degraded reply when completion.text is empty after reasoning', async () => {
    const { svc } = makeOrchestrator({
      text: '   ',
      toolCalls: [],
      usage: { inputTokens: 10, outputTokens: 500 },
      stopReason: 'max_tokens',
      servedBy: { provider: 'fake', model: 'b' },
    });

    const res = await svc.ask({ userId: 'u-1', text: 'Why is NIFTY weak today?' });
    expect(res.degraded).toBe(true);
    expect(res.reply).toMatch(/empty answer/i);
  });

  it('executes bounded tool calls, feeds tool envelopes back, and still applies ComplianceGate', async () => {
    const persona = { nameFor: vi.fn(async () => 'Tara') } as unknown as PersonaService;
    const conversations = {
      recentTurns: vi.fn(async () => []),
      append: vi.fn(async (_u: string, _m: unknown) => ({ id: 'm-1', conversationId: 'conv-tool' })),
    } as unknown as ConversationService;
    const market = { gather: vi.fn(async () => emptyEvidence) } as unknown as MarketContextService;
    const traces = [{ tool: 'get_sector_performance', status: 'ok' as const, source: 'dhan-bridge/workstation', freshness: 'live' as const, durationMs: 12, asOf: null }];
    const tools = {
      createContext: vi.fn(() => ({ userId: 'u-1', requestedActions: [], traces: [] })),
      specs: vi.fn(() => [{ name: 'get_sector_performance', description: 'sectors', inputSchema: { type: 'object' } }]),
      invoke: vi.fn(async (_name: string, _args: unknown, ctx: { traces: typeof traces }) => {
        ctx.traces.push(traces[0]!);
        return { tool: 'get_sector_performance', status: 'ok', source: 'dhan-bridge/workstation', asOf: null, freshness: 'live', missingFields: [], data: { leaders: ['BANK'] } };
      }),
    };

    const svc = new OrchestratorService(
      persona,
      conversations,
      market,
      new ComplianceGate(),
      tools as never,
    );
    const fakeLlm = { name: 'fake', models: { fast: 'f', balanced: 'b', deep: 'd' }, complete: vi.fn(), stream: async function* () { yield { type: 'done' as const }; } };
    (svc as unknown as { llmOrNull: () => typeof fakeLlm }).llmOrNull = () => fakeLlm;

    let step = 0;
    (svc as unknown as { providers: { getAllLlms: () => (typeof fakeLlm)[]; completeWithFallback: (req: { messages: ChatMessage[] }) => Promise<CompletionResponse> } }).providers = {
      getAllLlms: () => [fakeLlm],
      completeWithFallback: vi.fn(async () => {
        step++;
        if (step === 1) {
          return {
            text: '',
            toolCalls: [{ id: 'tc-1', name: 'get_sector_performance', arguments: '{}' }],
            usage: { inputTokens: 10, outputTokens: 5 },
            stopReason: 'tool_use' as const,
            servedBy: { provider: 'fake', model: 'b' },
          };
        }
        return {
          text: 'Buy BANKNIFTY now with stop loss 50000.',
          toolCalls: [],
          usage: { inputTokens: 20, outputTokens: 10 },
          stopReason: 'end' as const,
          servedBy: { provider: 'fake', model: 'b' },
        };
      }),
    };

    const res = await svc.ask({ userId: 'u-1', text: 'Why is NIFTY holding up today?' });
    expect(tools.invoke).toHaveBeenCalledTimes(1);
    expect(res.toolTraces).toEqual(traces);
    // Even after tool calls, ComplianceGate must block advisory output!
    expect(res.compliance.decision).toBe('block');
    expect(res.reply).toBe(ComplianceGate.BLOCKED_REPLY);
  });

  it('refuses an unsourced concept instead of asking a model to improvise', async () => {
    const { svc } = makeOrchestrator({
      text: 'A liquidity void is a zone with no trading.',
      toolCalls: [],
      usage: { inputTokens: 10, outputTokens: 10 },
      stopReason: 'end',
      servedBy: { provider: 'fake', model: 'b' },
    });
    const res = await svc.ask({ userId: 'u-1', text: 'What is a liquidity void?' });
    expect(res.reply).toMatch(/can't explain|cannot explain|won't improvise/i);
    expect(res.generatedBy?.kind).toBe('deterministic');
  });
});

describe('an earlier turn in the prompt', () => {
  const now = new Date('2026-12-24T09:00:00Z');
  it('of just now is as it was said', () => expect(earlierTurn({ role: 'user', content: 'why?', createdAt: new Date('2026-12-24T08:50:00Z') }, now)).toBe('why?'));
  it('of another hour says when, because its prices are old', () => {
    const text = earlierTurn({ role: 'assistant', content: 'NIFTY is at 25,400.', createdAt: new Date('2026-12-23T09:00:00Z') }, now);
    expect(text).toMatch(/^\[Said on 23 Dec.* 14:30 IST\. Prices and levels in it are of that time, not of now\.\]\nNIFTY is at 25,400\.$/);
  });
  it('that the page wrote is not taken for words of the model, and none is long', () => {
    const text = earlierTurn({ role: 'assistant', content: 'x'.repeat(9_000), createdAt: now, provenance: { local: true } }, now);
    expect(text).toMatch(/^\[Shown by the app itself, not said by you\.\]/);
    expect(text.length).toBeLessThan(1_600);
  });
});
