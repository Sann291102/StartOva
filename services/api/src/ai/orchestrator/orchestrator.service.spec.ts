import { describe, expect, it, vi } from 'vitest';
import type { ChatMessage, CompletionResponse } from '@startova/ai-core';
import { ComplianceGate } from '../compliance/compliance.gate';
import type { ConversationService } from '../conversation/conversation.service';
import type { MarketContextService, MarketEvidence } from '../market/market-context.service';
import type { PersonaService } from '../persona/persona.service';
import { OrchestratorService } from './orchestrator.service';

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
  (svc as unknown as { providers: { completeWithFallback: (req: { messages: ChatMessage[] }) => Promise<CompletionResponse> } }).providers = {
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
});
