import { BadRequestException, ConflictException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { CHAT_MODELS, chatModel, createChoiceProviders, estimateCostUsd, failureOf, type ChatModel, type CompletionRequest, type LlmProvider, type ModelFailure } from '@startova/ai-core';
import { PrismaService } from '../../prisma/prisma.service';

/** What is known of a model on this server. `works` and `failed` are its own last answer, never a guess from the key. */
export interface ModelState {
  state: 'works' | 'failed' | 'untested' | 'no_key';
  failure?: ModelFailure;
  at?: string;
  seconds?: number;
}
export interface ModelRow extends ModelState {
  id: string;
  label: string;
  company: string;
  /** The name of the setting that is missing, never a value. */
  key?: string;
}
/** One model, asked alone: it is always this one that answers, or nobody. */
export interface ChosenModel {
  model: ChatModel;
  llm: LlmProvider;
}

/** A sentence for each way it can fail, with what a person can do about it. */
export const FAILURE_WORDS: Record<ModelFailure, string> = {
  key_refused: 'the company did not accept the key',
  no_credit: 'the account has no credit left',
  no_model: 'this account may not use the model',
  busy: 'it is busy right now',
  slow: 'it took too long',
  rejected: 'it did not accept the question',
  down: 'it cannot be reached',
};

/**
 * Which model answers in Tara, for admins only.
 *
 * Customers keep the shared chain. Three things stand before they may choose: their
 * allowance counts tokens and not money, the privacy text does not name all three
 * companies yet, and Tara's tools read prices and paper orders that would go there.
 * So the right is read from the user row here, and never from what the page says.
 */
@Injectable()
export class ModelChoiceService {
  private readonly providers: Map<ChatModel['provider'], LlmProvider>;
  /** Of this process alone, safe to lose: then a model is untested again. */
  private readonly last = new Map<string, ModelState>();

  constructor(private readonly prisma: PrismaService, @Optional() providers?: Map<ChatModel['provider'], LlmProvider>) {
    this.providers = providers ?? createChoiceProviders();
  }

  async mayChoose(userId: string): Promise<boolean> {
    return Boolean((await this.prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } }))?.isAdmin);
  }

  async list(userId: string): Promise<{ allowed: boolean; models: ModelRow[] }> {
    if (!(await this.mayChoose(userId))) return { allowed: false, models: [] };
    return { allowed: true, models: CHAT_MODELS.map((m) => this.row(m)) };
  }

  /** The model to ask, or a refusal before anything is asked or kept. */
  async pick(userId: string, id: string): Promise<ChosenModel> {
    if (!(await this.mayChoose(userId))) throw new ForbiddenException('Choosing a model is not open to this account.');
    const model = chatModel(id);
    if (!model) throw new BadRequestException('There is no model with this name.');
    const provider = this.providers.get(model.provider);
    if (!provider) throw new ConflictException(`${model.company} is not connected on this server.`);
    return { model, llm: { name: provider.name, healthCheck: () => provider.healthCheck(), complete: (request) => this.ask(model, provider, request) } };
  }

  /** One short real question. It costs a little, so it runs on a press and never by itself. */
  async check(userId: string, id: string): Promise<ModelRow & { costUsd?: number }> {
    const { model, llm } = await this.pick(userId, id);
    try {
      const r = await llm.complete({ messages: [{ role: 'user', content: 'Answer with the one word: ready' }], maxTokens: 32 });
      return { ...this.row(model), costUsd: estimateCostUsd(r.servedBy.model, r.usage.inputTokens, r.usage.outputTokens, r.usage.cachedInputTokens) };
    } catch {
      return this.row(model);
    }
  }

  private async ask(model: ChatModel, provider: LlmProvider, request: CompletionRequest) {
    const from = Date.now();
    const note = (s: Pick<ModelState, 'state' | 'failure'>) => this.last.set(model.id, { ...s, at: new Date().toISOString(), seconds: Math.round((Date.now() - from) / 100) / 10 });
    try {
      const answer = await provider.complete({ ...request, model: model.id });
      note({ state: 'works' });
      return answer;
    } catch (err) {
      note({ state: 'failed', failure: failureOf(err) });
      throw err;
    }
  }

  private row(m: ChatModel): ModelRow {
    const base = { id: m.id, label: m.label, company: m.company };
    return this.providers.has(m.provider) ? { ...base, ...(this.last.get(m.id) ?? { state: 'untested' as const }) } : { ...base, state: 'no_key', key: m.key };
  }
}
