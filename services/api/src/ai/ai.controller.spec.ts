import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { AuthGuard } from '../auth/auth.guard';
import { AiController } from './ai.controller';
import { ComplianceGate } from './compliance/compliance.gate';
import type { ConversationService } from './conversation/conversation.service';
import type { ModelChoiceService } from './models/model-choice.service';
import type { OrchestratorService } from './orchestrator/orchestrator.service';
import type { PersonaService } from './persona/persona.service';

function makeMockRes() {
  const chunks: string[] = [];
  const headers: Record<string, string> = {};
  const res = {
    writableEnded: false,
    destroyed: false,
    setHeader: vi.fn((k: string, v: string) => {
      headers[k] = v;
    }),
    flushHeaders: vi.fn(),
    write: vi.fn((chunk: string) => {
      chunks.push(chunk);
      return true;
    }),
    end: vi.fn(() => {
      res.writableEnded = true;
    }),
  };
  return { res, chunks, headers };
}

function makeController(askImpl: OrchestratorService['ask']) {
  const persona = {} as PersonaService;
  const conversations = {} as ConversationService;
  const orchestrator = { ask: vi.fn(askImpl) } as unknown as OrchestratorService;
  return { ctrl: new AiController(persona, conversations, orchestrator, new ComplianceGate(), { isAdmin: async () => false, pick: async () => { throw new ForbiddenException(); } } as unknown as ModelChoiceService), orchestrator };
}

describe('AiController POST /ai/chat', () => {
  it('a customer who names a model is refused before a header is sent and before anything is asked', async () => {
    const { ctrl, orchestrator } = makeController(async () => { throw new Error('asked'); });
    const { res } = makeMockRes();
    await expect(ctrl.chat({ user: { sub: 'u-1' } }, res, { text: 'Why is NIFTY weak?', model: 'claude-opus-5-6' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(res.setHeader).not.toHaveBeenCalled();
    expect(orchestrator.ask).not.toHaveBeenCalled();
  });

  it('enforces AuthGuard and throttler metadata on chat and ask handlers', () => {
    const chatGuards = Reflect.getMetadata(GUARDS_METADATA, AiController.prototype.chat);
    const askGuards = Reflect.getMetadata(GUARDS_METADATA, AiController.prototype.ask);
    expect(chatGuards).toContain(AuthGuard);
    expect(askGuards).toContain(AuthGuard);

    const chatThrottleLimit = Reflect.getMetadata('THROTTLER:LIMITroute', AiController.prototype.chat);
    const askThrottleLimit = Reflect.getMetadata('THROTTLER:LIMITroute', AiController.prototype.ask);
    expect(chatThrottleLimit).toBeGreaterThan(0);
    expect(askThrottleLimit).toBeGreaterThan(0);
  });

  it('rejects blank and oversized messages before starting SSE', async () => {
    const { ctrl } = makeController(vi.fn());
    const { res } = makeMockRes();
    await expect(ctrl.chat({ user: { sub: 'u-1' } }, res, { text: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      ctrl.chat({ user: { sub: 'u-1' } }, res, { text: 'x'.repeat(4001) }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('streams meta, token, and done events matching the compliance-gated reply', async () => {
    const reply = 'NIFTY traded in a narrow range with muted breadth across large caps.';
    const { ctrl } = makeController(async () => ({
      reply,
      intent: 'analysis',
      specialist: 'technical',
      provenance: null,
      compliance: {
        decision: 'allow',
        findings: [],
        gateVersion: '1',
        evaluatedAt: new Date().toISOString(),
      },
      conversationId: 'conv-123',
      disclaimer: true,
    }));
    const { res, chunks, headers } = makeMockRes();

    await ctrl.chat({ user: { sub: 'u-1' } }, res, { text: 'Why is NIFTY rangebound?' });

    expect(headers['Content-Type']).toContain('text/event-stream');
    const joined = chunks.join('');
    expect(joined).toContain('event: meta\n');
    expect(joined).toContain('event: token\n');
    expect(joined).toContain('event: done\n');

    const tokenText = chunks
      .filter((c) => c.startsWith('event: token\n'))
      .map((c) => JSON.parse(c.split('data: ')[1]!.trim()).delta as string)
      .join('');
    expect(tokenText).toBe(reply);
    expect(res.end).toHaveBeenCalledTimes(1);
  });

  it('streams real tokens from the orchestrator and does not fake-chunk them again', async () => {
    const reply = 'NIFTY traded in a narrow range.';
    const persona = {} as PersonaService;
    const conversations = {} as ConversationService;
    const orchestrator = {
      ask: vi.fn(async (_input: unknown, _now: unknown, hooks?: { onToken?: (d: string) => void }) => {
        hooks?.onToken?.('NIFTY traded ');
        hooks?.onToken?.('in a narrow range.');
        return {
          reply,
          intent: 'analysis',
          specialist: 'technical',
          provenance: null,
          compliance: { decision: 'allow', findings: [], gateVersion: '1', evaluatedAt: new Date().toISOString() },
          conversationId: 'conv-stream',
          disclaimer: true,
          generatedBy: { kind: 'model', provider: 'anthropic', model: 'claude-sonnet-5' },
        };
      }),
    } as unknown as OrchestratorService;
    const ctrl = new AiController(persona, conversations, orchestrator, new ComplianceGate(), { isAdmin: async () => false, pick: async () => { throw new ForbiddenException(); } } as unknown as ModelChoiceService);
    const { res, chunks } = makeMockRes();
    await ctrl.chat({ user: { sub: 'u-1' } }, res, { text: 'Why is NIFTY rangebound?' });
    const tokenText = chunks
      .filter((c) => c.startsWith('event: token\n'))
      .map((c) => JSON.parse(c.split('data: ')[1]!.trim()).delta as string)
      .join('');
    expect(tokenText).toBe(reply);
    expect(chunks.join('')).toContain('event: status\n');
  });

  it('emits a generic error event without leaking internal exception messages', async () => {
    const { ctrl } = makeController(async () => {
      throw new Error('SECRET_DB_PASSWORD_LEAK');
    });
    const { res, chunks } = makeMockRes();

    await ctrl.chat({ user: { sub: 'u-1' } }, res, { text: 'Hello Tara' });
    const joined = chunks.join('');
    expect(joined).toContain('event: error\n');
    expect(joined).not.toContain('SECRET_DB_PASSWORD_LEAK');
    expect(res.end).toHaveBeenCalledTimes(1);
  });
});
