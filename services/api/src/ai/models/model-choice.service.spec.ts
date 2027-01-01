import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ModelCallError, type ChatModel, type CompletionRequest, type CompletionResponse, type LlmProvider } from '@startova/ai-core';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import { ModelChoiceService } from './model-choice.service';

/** The right is read from the user row, so the row is all there is here. No model is asked. */
function setup(isAdmin: boolean, complete?: (r: CompletionRequest) => Promise<CompletionResponse>) {
  const findUnique = vi.fn(async () => ({ isAdmin }));
  const providers = new Map<ChatModel['provider'], LlmProvider>(complete ? [['anthropic', { name: 'anthropic', complete, healthCheck: async () => true }]] : []);
  return { svc: new ModelChoiceService({ user: { findUnique } } as unknown as PrismaService, providers), findUnique };
}
const answer: CompletionResponse = { text: 'ready', toolCalls: [], stopReason: 'end', usage: { inputTokens: 100, outputTokens: 10 }, servedBy: { provider: 'anthropic', model: 'claude-sonnet-5-6' } };

describe('choosing the model that answers', () => {
  it('a customer is shown nothing and may ask for nothing', async () => {
    const ask = vi.fn(async () => answer);
    const { svc } = setup(false, ask);
    expect(await svc.list('u')).toEqual({ allowed: false, models: [] });
    await expect(svc.pick('u', 'claude-sonnet-5-6')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.check('u', 'claude-sonnet-5-6')).rejects.toBeInstanceOf(ForbiddenException);
    expect(ask).not.toHaveBeenCalled();
  });

  it('only a name on the list is taken, and only of a company that is connected', async () => {
    const { svc } = setup(true, async () => answer);
    await expect(svc.pick('u', 'claude-opus-9')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.pick('u', 'grok-4.7')).rejects.toBeInstanceOf(ConflictException);
  });

  it('a filled-in key is not yet a model that works: its own answer is', async () => {
    const asked: CompletionRequest[] = [];
    const { svc } = setup(true, async (r) => { asked.push(r); return answer; });
    const row = async (id: string) => (await svc.list('u')).models.find((m) => m.id === id);
    expect(await row('claude-sonnet-5-6')).toMatchObject({ state: 'untested' });
    expect(await row('grok-4.7')).toMatchObject({ state: 'no_key', key: 'XAI_API_KEY' });
    expect(await svc.check('u', 'claude-sonnet-5-6')).toMatchObject({ state: 'works', costUsd: 0.0003 });
    expect(asked[0]!.model).toBe('claude-sonnet-5-6');
    expect(await row('claude-sonnet-5-6')).toMatchObject({ state: 'works' });
    expect(await row('claude-opus-5-6')).toMatchObject({ state: 'untested' });
  });

  it('a model that fails says why, and never with the words of the company', async () => {
    const { svc } = setup(true, async () => { throw new ModelCallError('anthropic completion failed: 402 secret detail', 'no_credit', 402); });
    const r = await svc.check('u', 'claude-sonnet-5-6');
    expect(r).toMatchObject({ state: 'failed', failure: 'no_credit' });
    expect(JSON.stringify(r)).not.toContain('secret detail');
  });
});
