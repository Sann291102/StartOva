import { BadRequestException, ConflictException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { CHAT_MODELS, chatModel, createChoiceProviders, estimateCostUsd, failureOf, type ChatModel, type CompletionRequest, type LlmProvider, type ModelFailure } from '@startova/ai-core';
import { EntitlementsService } from '../../entitlements/entitlements.service';
import { PrismaService } from '../../prisma/prisma.service';

/** The plan right that opens the models of the large companies. Only a plan that grants it, or an admin's grant, opens them. */
export const MAJOR_MODELS = 'ai_major_models';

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
/** What a customer is told: open or not, and never a setting, a failure or a cost of ours. */
export interface CustomerModelRow { id: string; label: string; company: string; state: 'locked' | 'ready' | 'no_key' }
export interface ModelList { admin: boolean; models: Array<ModelRow | CustomerModelRow> }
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

const forCustomers = (m: ChatModel) => m.provider !== 'freellmapi';

/**
 * Which model answers in Tara.
 *
 * Everybody has the shared chain, which costs them nothing. The models of the large
 * companies are shown to everybody and open only with the right `ai_major_models`.
 * No plan grants it yet. Before one does: the allowance has to count money and not
 * tokens, and the privacy text has to name all three companies.
 *
 * FreeLLMAPI is for admins trying things out. Customers never see it, paid or not.
 * The right is read here on every question, and never from what the page says.
 */
@Injectable()
export class ModelChoiceService {
  private readonly providers: Map<ChatModel['provider'], LlmProvider>;
  /** Of this process alone, safe to lose: then a model is untested again. */
  private readonly last = new Map<string, ModelState>();

  constructor(private readonly prisma: PrismaService, private readonly entitlements: EntitlementsService, @Optional() providers?: Map<ChatModel['provider'], LlmProvider>) {
    this.providers = providers ?? createChoiceProviders();
  }

  async isAdmin(userId: string): Promise<boolean> {
    return Boolean((await this.prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } }))?.isAdmin);
  }

  async list(userId: string): Promise<ModelList> {
    if (await this.isAdmin(userId)) return { admin: true, models: CHAT_MODELS.map((m) => this.row(m)) };
    const open = await this.hasMajor(userId);
    return {
      admin: false,
      models: CHAT_MODELS.filter(forCustomers).map(({ id, label, company, provider }) => ({ id, label, company, state: !open ? 'locked' : this.providers.has(provider) ? 'ready' : 'no_key' })),
    };
  }

  private async hasMajor(userId: string): Promise<boolean> {
    return (await this.entitlements.check(userId, MAJOR_MODELS)).allowed;
  }

  /** The model to ask, or a refusal before anything is asked or kept. */
  async pick(userId: string, id: string): Promise<ChosenModel> {
    const model = chatModel(id), admin = await this.isAdmin(userId);
    if (!admin && !((!model || forCustomers(model)) && (await this.hasMajor(userId)))) throw new ForbiddenException('This model is not open to this account.');
    if (!model) throw new BadRequestException('There is no model with this name.');
    const provider = this.providers.get(model.provider);
    if (!provider) throw new ConflictException(`${model.company} is not connected on this server.`);
    return {
      model,
      llm: {
        name: provider.name,
        healthCheck: () => provider.healthCheck(),
        complete: (request) => this.ask(model, provider, request),
        ...(provider.stream
          ? {
              stream: (request) => this.streamAsk(model, provider, request),
            }
          : {}),
      },
    };
  }

  /** One short real question. It costs a little, so it runs on a press and never by itself. */
  async check(userId: string, id: string): Promise<ModelRow & { costUsd?: number }> {
    if (!(await this.isAdmin(userId))) throw new ForbiddenException('Only an admin can check a model.');
    const { model, llm } = await this.pick(userId, id);
    try {
      const r = await llm.complete({ messages: [{ role: 'user', content: 'Answer with the one word: ready' }], maxTokens: 32 });
      return { ...this.row(model), costUsd: estimateCostUsd(r.servedBy.model, r.usage.inputTokens, r.usage.outputTokens, r.usage.cachedInputTokens) };
    } catch {
      return this.row(model);
    }
  }

  private async *streamAsk(model: ChatModel, provider: LlmProvider, request: CompletionRequest) {
    const from = Date.now();
    const note = (s: Pick<ModelState, 'state' | 'failure'>) => this.last.set(model.id, { ...s, at: new Date().toISOString(), seconds: Math.round((Date.now() - from) / 100) / 10 });
    try {
      for await (const event of provider.stream!({ ...request, model: model.id })) yield event;
      note({ state: 'works' });
    } catch (err) {
      note({ state: 'failed', failure: failureOf(err) });
      throw err;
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
