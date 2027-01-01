import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ModelCallError, type ChatModel, type CompletionRequest, type CompletionResponse, type LlmProvider } from '@startova/ai-core';
import { describe, expect, it, vi } from 'vitest';
import type { EntitlementsService } from '../../entitlements/entitlements.service';
import type { PrismaService } from '../../prisma/prisma.service';
import { MAJOR_MODELS, ModelChoiceService } from './model-choice.service';

/** The user row says who is an admin, the plan what is open. No model is asked. */
function setup(isAdmin: boolean, complete?: (r: CompletionRequest) => Promise<CompletionResponse>, rights: string[] = []) {
  const findUnique = vi.fn(async () => ({ isAdmin }));
  const providers = new Map<ChatModel['provider'], LlmProvider>(complete ? [['anthropic', { name: 'anthropic', complete, healthCheck: async () => true }]] : []);
  const check = async (_user: string, capability: string) => ({ allowed: rights.includes(capability) });
  return { svc: new ModelChoiceService({ user: { findUnique } } as unknown as PrismaService, { check } as unknown as EntitlementsService, providers), findUnique };
}
const answer: CompletionResponse = { text: 'ready', toolCalls: [], stopReason: 'end', usage: { inputTokens: 100, outputTokens: 10 }, servedBy: { provider: 'anthropic', model: 'claude-sonnet-5-6' } };

describe('choosing the model that answers', () => {
  it('a customer sees the large models locked, and none of our settings', async () => {
    const ask = vi.fn(async () => answer);
    const { svc } = setup(false, ask);
    const { admin, models } = await svc.list('u');
    expect(admin).toBe(false);
    expect(models.map((m) => m.label)).toEqual(expect.arrayContaining(['Claude Opus 5.6', 'GPT-6.2 Sol', 'Grok 4.7']));
    for (const m of models) expect(m).toEqual({ id: m.id, label: m.label, company: m.company, state: 'locked' });
    expect(JSON.stringify(models)).not.toMatch(/FreeLLMAPI|API_KEY/);
    await expect(svc.pick('u', 'claude-sonnet-5-6')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.check('u', 'claude-sonnet-5-6')).rejects.toBeInstanceOf(ForbiddenException);
    expect(ask).not.toHaveBeenCalled();
  });

  it('the right opens them, but not the trial router and not the check', async () => {
    const ask = vi.fn(async () => answer);
    const { svc } = setup(false, ask, [MAJOR_MODELS]);
    const state = async (id: string) => (await svc.list('u')).models.find((m) => m.id === id);
    expect(await state('claude-sonnet-5-6')).toEqual({ id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', company: 'Anthropic', state: 'ready' });
    expect(await state('grok-4.7')).toMatchObject({ state: 'no_key' });
    expect(await state('auto')).toBeUndefined();
    expect((await svc.pick('u', 'claude-sonnet-5-6')).model.id).toBe('claude-sonnet-5-6');
    await expect(svc.pick('u', 'auto')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.check('u', 'claude-sonnet-5-6')).rejects.toBeInstanceOf(ForbiddenException);
    expect(ask).not.toHaveBeenCalled();
  });

  it('another paid right does not open them', async () => {
    const { svc } = setup(false, async () => answer, ['sentinel', 'intelligence_addon', 'ai_assistant']);
    await expect(svc.pick('u', 'claude-sonnet-5-6')).rejects.toBeInstanceOf(ForbiddenException);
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
