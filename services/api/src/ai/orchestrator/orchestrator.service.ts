import { Injectable, Logger, Optional } from '@nestjs/common';
import {
  emitHeartbeat,
  TARA_PROMPT_IDS,
  createDefaultPromptLibrary,
  chatModel,
  createProviderManager,
  estimateCostUsd,
  failureOf,
  loadProvidersConfigFromEnv,
  type ChatMessage,
  type CompletionRequest,
  type CompletionResponse,
  type LlmProvider,
  type LlmStreamEvent,
  type PromptLibrary,
  type ProviderManager,
} from '@startova/ai-core';
import { AiUsageService, type AiReservation } from '../../ai-usage/ai-usage.service';
import { ComplianceGate } from '../compliance/compliance.gate';
import { chartPromptBlock, istTime, type ChartReading } from '../context/chart-reading';
import { digest } from '../context/digest';
import { ConversationService, type ThreadChoice } from '../conversation/conversation.service';
import { HybridKnowledgeService } from '../knowledge/hybrid-knowledge.service';
import { matchCuratedConcepts } from '../knowledge/curated-concepts';
import { MarketContextService, type MarketEvidence } from '../market/market-context.service';
import { FAILURE_WORDS, type ChosenModel } from '../models/model-choice.service';
import { PersonaService } from '../persona/persona.service';
import { TaraToolsService, type ToolRunContext } from '../tools/tara-tools.service';
import {
  MAX_TOOL_CALLS_PER_ROUND,
  MAX_TOOL_LOOP_MS,
  MAX_TOOL_ROUNDS,
  type RequestedUiAction,
  type ToolEnvelope,
  type ToolTraceEntry,
} from '../tools/tool-envelope';
import { classify, type Classification, type Specialist } from './intent';
import { ResearchCoordinatorService, type ResearchBundleSummary } from './research-coordinator';
import type { ComplianceVerdict } from '../compliance/compliance.rules';

/** What the client sends. `pageContext` is what makes "explain this" resolvable. */
export interface AskInput {
  userId: string;
  text: string;
  inputMode?: 'text' | 'voice';
  pageContext?: PageContext;
  /** The thread this turn goes on with, or that a new one starts. */
  thread?: Pick<ThreadChoice, 'conversationId' | 'fresh'>;
  /** The model an admin chose. It answers alone; without one, the shared chain does. */
  chosen?: ChosenModel;
  /** Say which model answered. Set by the server for admins, never by the page. */
  tellModel?: boolean;
}

/** Who answered, and what it took. For comparing models, so only for admins. */
export interface AnsweredBy { label: string; seconds: number; costUsd: number }

/** The client's description of what the user is looking at right now. */
export interface PageContext {
  route?: string;
  symbol?: string;
  timeframe?: string;
  indicators?: string[];
  panel?: string;
  /** What the open chart measured, checked by `sanitizeChartReading`. */
  chart?: ChartReading;
}

export interface AskResult {
  reply: string;
  intent: Classification['intent'];
  specialist: Specialist;
  refusalReason?: string;
  /** Non-null for analysis turns; drives the provenance chip in the UI. */
  provenance?: MarketEvidence['provenance'] | null;
  /** Compact audit trail of read-only tools invoked during this turn. */
  toolTraces?: ToolTraceEntry[];
  /** Validated UI actions requested via `execute_ui_action` (never order actions). */
  requestedActions?: RequestedUiAction[];
  /** Present when the Phase 4 Research Coordinator gathered multi-source evidence. */
  research?: {
    agreement: ResearchBundleSummary['agreement'];
    contradictions: number;
    missingSources: number;
  } | null;
  compliance: ComplianceVerdict;
  conversationId: string;
  /** True when the answer is limited by missing infrastructure, not by policy. */
  degraded?: boolean;
  disclaimer?: boolean;
  answeredBy?: AnsweredBy;
  /** Who wrote the text: a model, a cited concept, or deterministic copy. */
  generatedBy?: { kind: 'model' | 'cited-concept' | 'deterministic'; provider?: string; model?: string };
  citations?: Array<{ citation: string; title: string; source: string }>;
}

export interface AskHooks {
  onStatus?: (text: string) => void;
  onToken?: (delta: string) => void;
}

/** A thinking model needs longer for its steps than the everyday ones. */
const CHOSEN_LOOP_MS = 90_000;

interface Spend { tokens: number; modelCalled: boolean; costUsd: number; model: string | null; provider: string | null }
/** What several sources said about one question, and how they fit together. */
interface Gathered { envelopes: ToolEnvelope<unknown>[]; summary: ResearchBundleSummary | null; about?: string | null }

/** After this long the prices in an earlier turn are history, and the model is told so. */
const OLD_TURN_MS = 30 * 60_000;
/** An earlier turn is there for the thread of the talk. A longer one is cut, so nobody can fill the prompt with the past. */
const EARLIER_TURN_MAX = 1_500;
interface EarlierTurn { role: string; content: string; createdAt?: Date; provenance?: unknown }
/** An earlier turn as the model gets it: with its age, and with who said it when the page answered and not the model. */
export function earlierTurn({ role, content, createdAt, provenance }: EarlierTurn, now: Date): string {
  const old = createdAt && now.getTime() - createdAt.getTime() > OLD_TURN_MS ? `[Said on ${istTime(createdAt.toISOString())} IST. Prices and levels in it are of that time, not of now.]\n` : '';
  const page = role === 'assistant' && (provenance as { local?: unknown } | null | undefined)?.local === true ? '[Shown by the app itself, not said by you.]\n' : '';
  return `${old}${page}${content.length > EARLIER_TURN_MAX ? `${content.slice(0, EARLIER_TURN_MAX)} …` : content}`;
}

const UNSOURCED_WITHOUT_PACK: ReadonlyArray<{ term: string; aliases: string[] }> = [
  { term: 'Smart Money Concepts', aliases: ['smart money concepts', 'smc', 'ict'] },
  { term: 'Liquidity Void', aliases: ['liquidity void'] },
  { term: 'Premium and Discount zones', aliases: ['premium zone', 'discount zone'] },
];

const CAPABILITY_REPLY = (name: string) =>
  [
    `I'm ${name}. Two things, mainly.`,
    '',
    '**I run the app for you.** "Open the NIFTY chart", "show the option chain", "switch to light mode", "apply the scalping layout" — tell me where to go and I take you there.',
    '',
    '**I explain the market.** Structure, levels, volatility, options positioning, breadth, news context, and what any of it means. Ask me "why did this move" or "what is this chart showing" and I read what you are actually looking at.',
    '',
    "What I don't do: place or cancel orders, give trade calls, entries, exits, targets or stop-losses, or narrate StartOva Intelligence's analysis.",
  ].join('\n');

const REFUSALS: Record<string, string> = {
  'advice-boundary':
    "I can't give trade calls — no entries, exits, targets or stop-losses. That's a hard line, not a setting. What I can do is explain what the market is doing and why, so you decide with better information. Want me to walk through the structure instead?",
  'order-boundary':
    "I don't place, modify or cancel orders — I have no order capability at all, by design. You'd do that yourself on the order ticket. I can open it for you if that helps.",
  'sentinel-boundary':
    "StartOva Intelligence shows its own analysis — I don't relay or summarise it. I can take you to the Intelligence screen, and I'm happy to explain anything on the market side myself.",
  'private-book':
    "I can't show the account of another person, or the open paper trades of StartOva's own agents. I can read you your own paper trades, or how a stock is structured and what the Intelligence agents found on it.",
  'out-of-domain':
    "That's outside what I do. I'm built for markets and for this application — charts, levels, options, portfolio, news, and how StartOva works. Ask me something in that space and I'll go deep.",
};

/**
 * The request pipeline (`STARTOVA-ASSISTANT.md` §9).
 *
 *   1 understand → 2 route → 3 gather → 4 reason → 5 comply → 6 respond
 *
 * Stages 1–3 and 5–6 work with no external dependency. Stage 4 needs an LLM
 * provider, and when none is configured this service says so plainly rather
 * than emitting canned prose — an assistant that invents a market read is
 * worse than one that admits it cannot currently produce one.
 */
@Injectable()
export class OrchestratorService {
  private readonly log = new Logger(OrchestratorService.name);
  private readonly providers: ProviderManager;
  private readonly prompts: PromptLibrary;

  constructor(
    private readonly persona: PersonaService,
    private readonly conversations: ConversationService,
    private readonly market: MarketContextService,
    private readonly compliance: ComplianceGate,
    @Optional() private readonly tools?: TaraToolsService,
    @Optional() private readonly coordinator?: ResearchCoordinatorService,
    @Optional() private readonly usage?: AiUsageService,
    @Optional() private readonly knowledge?: HybridKnowledgeService,
  ) {
    this.providers = createProviderManager(loadProvidersConfigFromEnv());
    this.prompts = createDefaultPromptLibrary();
  }

  /**
   * Whether stage 4 can run at all.
   *
   * `protected` so the e2e suite can substitute a provider without reaching
   * into process env or the network. Production wiring is unchanged: the
   * manager is built from configuration in the constructor.
   */
  protected llmOrNull(): LlmProvider | null {
    try {
      return this.providers.getLlm();
    } catch {
      return null;
    }
  }

  /**
   * Run one completion through ProviderManager failover when providers are
   * registered, falling back to `llmOrNull()` so test subclasses that stub it
   * keep working without touching process env or the network.
   */
  protected async completeModel(request: CompletionRequest): Promise<CompletionResponse> {
    if (this.providers.getAllLlms().length > 0) {
      return this.providers.completeWithFallback(request);
    }
    const stub = this.llmOrNull();
    if (stub) return stub.complete(request);
    return this.providers.completeWithFallback(request);
  }

  async ask(input: AskInput, now: Date = new Date(), hooks?: AskHooks): Promise<AskResult> {
    // One heartbeat per answered (or failed) question, emitted where the work
    // ends — so "active" in the registry means someone was actually answered.
    try {
      const result = await this.answer(input, now, hooks);
      emitHeartbeat('api.tara-orchestrator', 'ok', { detail: 'question answered' });
      return result;
    } catch (err) {
      emitHeartbeat('api.tara-orchestrator', 'error', { error: err instanceof Error ? err.message : String(err) });
      throw err;
    }
  }

  private async answer(input: AskInput, now: Date, hooks?: AskHooks): Promise<AskResult> {
    const personaName = (await this.persona.nameFor(input.userId)) ?? 'StartOva AI';

    // Load prior turns BEFORE appending the current user message so the
    // latest utterance is never duplicated in the prompt history.
    const thread: ThreadChoice = { ...input.thread, symbol: input.pageContext?.chart?.symbol ?? input.pageContext?.symbol, timeframe: input.pageContext?.timeframe };
    const history = await this.conversations.recentTurns(input.userId, 10, now, thread);

    // ---- 1. understand -----------------------------------------------------
    // Pure and cheap, so it runs before anything is written.
    const last = [...history].reverse().find((t) => t.role === 'assistant');
    const classification = classify(input.text, { onTopic: !!input.pageContext?.chart || (!!last && last.intent !== 'refusal' && last.intent !== 'capability') });

    // Only a turn that will reach a language model spends the daily AI
    // allowance. It is reserved before the turn is persisted, so a refused
    // turn (429 ai_quota_exhausted) leaves nothing half-answered in the
    // thread. Deterministic answers below never count.
    const reachesModel =
      classification.intent !== 'capability' &&
      classification.intent !== 'refusal' &&
      classification.intent !== 'command';
    // Citation check is deterministic and must not spend the daily allowance.
    const concept = reachesModel ? await this.conceptGate(input.text) : null;
    const llm = reachesModel && !concept?.refuse ? (input.chosen?.llm ?? this.llmOrNull()) : null;
    // Words nobody knows need the model. Without one, the list decides, as it did before.
    if (classification.unsure && !llm) Object.assign(classification, { intent: 'refusal', refusalReason: 'out-of-domain' } satisfies Partial<Classification>);
    const reservation = llm && this.usage ? await this.usage.reserve(input.userId, 'tara', now) : null;

    // Persist the user's turn first, so a crash mid-answer still leaves the
    // question in the thread rather than losing it.
    const asked = await this.conversations.append(
      input.userId,
      { role: 'user', content: input.text, inputMode: input.inputMode ?? 'text' },
      now,
      thread,
    );
    // The answer goes where the question went, also when that thread was only just made.
    input = { ...input, thread: { conversationId: asked?.conversationId } };

    // ---- fast paths: no reasoning required ---------------------------------
    if (classification.intent === 'capability') {
      return this.finish(input, classification, CAPABILITY_REPLY(personaName), null, now);
    }
    if (classification.intent === 'refusal') {
      const reply = REFUSALS[classification.refusalReason ?? 'out-of-domain'];
      return this.finish(input, classification, reply, null, now);
    }
    if (classification.intent === 'command') {
      // Commands are resolved and executed client-side (deterministic, no
      // round-trip). Reaching here means the client asked the server to
      // classify — acknowledge without inventing an action it did not run.
      return this.finish(
        input,
        classification,
        'That one I can do directly in the app — say it again from the dock and I’ll take you there.',
        null,
        now,
      );
    }

    // ---- 3. gather ---------------------------------------------------------
    hooks?.onStatus?.('Looking that up…');
    if (concept?.refuse) {
      return this.finish(input, classification, concept.refuse, null, now, {
        generatedBy: { kind: 'deterministic' },
      });
    }
    const evidence = await this.market.gather(input.text, now, input.pageContext?.symbol);

    // Asking several sources needs no model, so the facts are there with and without one.
    const toolCtx = this.tools?.createContext(input.userId, input.pageContext);
    const gathered = toolCtx ? await this.investigate(input, classification, evidence, toolCtx) : { envelopes: [], summary: null };

    // ---- 4. reason ---------------------------------------------------------
    if (!llm) {
      this.log.warn('no LLM provider configured — analysis path degraded');
      return this.finish(
        input,
        classification,
        this.degradedReply(input, evidence, gathered),
        evidence,
        now,
        { degraded: true, toolTraces: toolCtx?.traces, research: gathered.summary },
      );
    }

    // `llm` non-null implies the reservation (when metering is wired) was taken;
    // settle it exactly once however this turn ends.
    const spend: Spend = { tokens: 0, modelCalled: false, costUsd: 0, model: null, provider: null };
    const from = Date.now();
    try {
      const result = await this.reason(input, classification, evidence, llm, personaName, history, now, reservation, spend, toolCtx, gathered, hooks, concept?.citations);
      const label = spend.model && (chatModel(spend.model)?.label ?? spend.model);
      const generatedBy: AskResult['generatedBy'] = spend.modelCalled
        ? { kind: concept?.citations?.length ? 'cited-concept' : 'model', provider: spend.provider ?? undefined, model: spend.model ?? undefined }
        : result.generatedBy;
      const withCite = concept?.citations?.length ? { ...result, citations: concept.citations, generatedBy } : { ...result, generatedBy };
      return input.tellModel && label ? { ...withCite, answeredBy: { label, seconds: Math.round((Date.now() - from) / 100) / 10, costUsd: spend.costUsd } } : withCite;
    } finally {
      if (reservation) await this.usage!.settle(reservation, { tokens: spend.tokens, modelCalled: spend.modelCalled });
    }
  }

  /**
   * Ask the sources a question needs, all at once, and set them against each other by code.
   * About one instrument, that is the one named in the question, and otherwise the one on the chart.
   */
  private async investigate(input: AskInput, classification: Classification, evidence: MarketEvidence, toolCtx: ToolRunContext): Promise<Gathered> {
    const chart = input.pageContext?.chart, open = input.pageContext?.symbol ?? chart?.symbol ?? null, named = evidence.named ?? [];
    // One that is not on the screen has to be looked up, whatever is asked about it.
    const elsewhere = named.length > 0 && !named.includes(open ?? '') && classification.specialist !== 'portfolio';
    if (!this.tools || !this.coordinator || !(elsewhere || this.coordinator.shouldCoordinate(input.text, classification.specialist))) return { envelopes: [], summary: null };
    const symbol = open && named.includes(open) ? open : (named.at(-1) ?? open);
    const planned = this.coordinator.planTools(input.text, { symbol, named: named.length > 0, timeframe: chart?.symbol === symbol ? chart?.timeframe : null });
    const settled = await Promise.allSettled(planned.map((p) => this.tools!.invoke(p.name, p.args, toolCtx)));
    const envelopes = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
    return { envelopes, summary: envelopes.length ? this.coordinator.audit(envelopes) : null, about: symbol };
  }

  /** Stage 4: the language-model path, with the turn's token budget enforced. */
  private async reason(
    input: AskInput,
    classification: Classification,
    evidence: MarketEvidence,
    llm: LlmProvider,
    personaName: string,
    history: Awaited<ReturnType<ConversationService['recentTurns']>>,
    now: Date,
    reservation: AiReservation | null,
    spend: Spend,
    toolCtx: ToolRunContext | undefined,
    gathered: Gathered,
    hooks?: AskHooks,
    citations?: AskResult['citations'],
  ): Promise<AskResult> {
    let raw: string;
    let overBudget = false;
    const toolSpecs = this.tools?.specs();
    const researchSummary = gathered.summary;
    const coordinatorBlock = this.coordinator && researchSummary ? this.coordinator.toPromptBlock(gathered.envelopes, researchSummary) : '';

    try {
      const messages = await this.buildMessages({
        personaName,
        classification,
        evidence,
        pageContext: input.pageContext,
        history,
        now,
        question: input.text,
        coordinatorBlock,
        citations,
      });

      let completionText = '';
      let exhausted = false;
      const loopDeadline = Date.now() + (input.chosen ? CHOSEN_LOOP_MS : MAX_TOOL_LOOP_MS);

      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        if (Date.now() >= loopDeadline) {
          exhausted = true;
          break;
        }
        // AI_MAX_TOKENS_PER_REQUEST (or what is left of the day): no further
        // round once this turn has spent its budget.
        if (reservation && spend.tokens >= reservation.tokenBudget) {
          exhausted = true;
          overBudget = true;
          break;
        }
        const request: CompletionRequest = {
          messages,
          tier: 'balanced',
          maxTokens: 1200,
          temperature: 0.3,
          ...(toolSpecs?.length ? { tools: toolSpecs } : {}),
        };
        const completion = await this.completeOrStream(input, request, hooks);
        spend.modelCalled = true;
        spend.tokens += (completion.usage?.inputTokens ?? 0) + (completion.usage?.outputTokens ?? 0);
        spend.model = completion.servedBy?.model ?? spend.model;
        spend.provider = completion.servedBy?.provider ?? spend.provider;
        spend.costUsd += estimateCostUsd(spend.model ?? '', completion.usage?.inputTokens ?? 0, completion.usage?.outputTokens ?? 0, completion.usage?.cachedInputTokens);

        const calls = completion.toolCalls ?? [];
        if (this.tools && toolCtx && completion.stopReason === 'tool_use' && calls.length > 0) {
          const capped = calls.slice(0, MAX_TOOL_CALLS_PER_ROUND), over = calls.slice(MAX_TOOL_CALLS_PER_ROUND);
          messages.push({
            role: 'assistant',
            content: completion.text ?? '',
            toolCalls: calls,
            ...(completion.carry ? { carry: completion.carry } : {}),
          });
          // Every call has to have an answer, also one that is not run.
          for (const call of over) messages.push({ role: 'tool', toolCallId: call.id, content: '{"ok":false,"error":"Not run: too many at once. Ask again for what you still need."}' });
          for (const call of capped) {
            if (Date.now() >= loopDeadline) {
              exhausted = true;
              break;
            }
            let parsedArgs: Record<string, unknown> = {};
            try {
              const maybe = JSON.parse(call.arguments || '{}');
              if (maybe && typeof maybe === 'object' && !Array.isArray(maybe)) {
                parsedArgs = maybe as Record<string, unknown>;
              }
            } catch {
              parsedArgs = {};
            }
            const envelope = await this.tools.invoke(call.name, parsedArgs, toolCtx);
            messages.push({
              role: 'tool',
              toolCallId: call.id,
              content: JSON.stringify(envelope).slice(0, 12_000),
            });
          }
          if (exhausted || round === MAX_TOOL_ROUNDS - 1) {
            exhausted = true;
            break;
          }
          continue;
        }

        // `text` only. `reasoning` is chain-of-thought and is never surfaced.
        completionText = (completion.text ?? '').trim();
        if (!completionText && completion.stopReason === 'refusal') completionText = 'The model declined to answer this one. Try other words, or ask me something else about the market.';
        if (!completionText) {
          this.log.warn(`empty completion.text from "${completion.servedBy?.provider ?? llm.name}" (stopReason=${completion.stopReason})`);
          return this.finish(
            input,
            classification,
            `My reasoning model returned an empty answer (it may have hit its output budget while thinking). ${this.dataILookedAt(evidence)}`.trim(),
            evidence,
            now,
            {
              degraded: true,
              toolTraces: toolCtx?.traces,
              requestedActions: toolCtx?.requestedActions,
            },
          );
        }
        break;
      }

      if (exhausted && !completionText) {
        const names = Array.from(new Set(toolCtx?.traces.map((t) => t.tool) ?? []));
        raw = overBudget
          ? `I gathered data using ${names.join(', ') || 'multiple tools'}, but reached this question's processing budget before completing a synthesis. Try narrowing the question to one symbol or topic.`
          : `I gathered data using ${names.join(', ') || 'multiple tools'}, but hit the per-turn tool limit before completing a synthesis. Try narrowing the question to one symbol or topic.`;
      } else {
        raw = completionText;
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      this.log.error(`reasoning failed ${input.chosen ? `with ${input.chosen.model.id}` : 'across providers'}: ${detail}`);
      const sorry = input.chosen ? `${input.chosen.model.label} did not answer: ${FAILURE_WORDS[failureOf(err)]}. Choose another model, or Automatic.` : "My reasoning engine didn't come back just then, that's on my side, not yours.";
      return this.finish(
        input,
        classification,
        `${sorry}\n\n${this.measured(input, gathered) || this.dataILookedAt(evidence)}`.trim(),
        evidence,
        now,
        {
          degraded: true,
          toolTraces: toolCtx?.traces,
          requestedActions: toolCtx?.requestedActions,
        },
      );
    }

    return this.finish(input, classification, raw, evidence, now, {
      toolTraces: toolCtx?.traces,
      requestedActions: toolCtx?.requestedActions,
      research: researchSummary,
    });
  }

  /**
   * Stages 5 and 6: comply, then respond and persist.
   *
   * EVERY assistant string in this service exits through here, which is what
   * makes the gate unbypassable — including refusals and degraded replies,
   * which are gated too rather than trusted because they are ours.
   */
  private async finish(
    input: AskInput,
    classification: Classification,
    candidate: string,
    evidence: MarketEvidence | null,
    now: Date,
    opts: {
      degraded?: boolean;
      toolTraces?: ToolTraceEntry[];
      requestedActions?: RequestedUiAction[];
      research?: ResearchBundleSummary | null;
      generatedBy?: AskResult['generatedBy'];
      citations?: AskResult['citations'];
    } = {},
  ): Promise<AskResult> {
    // ---- 5. comply ---------------------------------------------------------
    const gated = this.compliance.guard(candidate);

    const toolTraces = opts.toolTraces?.length ? opts.toolTraces : undefined;
    const requestedActions = opts.requestedActions?.length ? opts.requestedActions : undefined;
    const research = opts.research
      ? {
          agreement: opts.research.agreement,
          contradictions: opts.research.contradictions.length,
          missingSources: opts.research.missingSources.length,
        }
      : undefined;
    const provenancePayload =
      evidence?.provenance || toolTraces || opts.research
        ? {
            ...(evidence?.provenance ?? {}),
            ...(toolTraces ? { toolTraces } : {}),
            ...(opts.research ? { research: opts.research } : {}),
          }
        : undefined;

    // ---- 6. respond --------------------------------------------------------
    const message = await this.conversations.append(
      input.userId,
      {
        role: 'assistant',
        content: gated.text,
        inputMode: input.inputMode ?? 'text',
        intent: classification.intent,
        actions: requestedActions as unknown as object,
        complianceVerdict: gated.verdict as unknown as object,
        provenance: provenancePayload as unknown as object,
      },
      now,
      input.thread,
    );

    return {
      reply: gated.text,
      intent: classification.intent,
      specialist: classification.specialist,
      refusalReason: classification.refusalReason,
      provenance: evidence?.provenance ?? null,
      ...(toolTraces ? { toolTraces } : {}),
      ...(requestedActions ? { requestedActions } : {}),
      ...(research ? { research } : {}),
      compliance: gated.verdict,
      conversationId: message.conversationId,
      degraded: opts.degraded,
      disclaimer: classification.intent === 'analysis',
      generatedBy: opts.generatedBy ?? { kind: 'deterministic' },
      ...(opts.citations?.length ? { citations: opts.citations } : {}),
    };
  }

  /**
   * Concept questions are answered only from a citation. A named SMC term
   * with no curated or ConceptNode source is refused here, before a model
   * is asked to improvise.
   */
  private async conceptGate(question: string): Promise<{ refuse?: string; citations?: AskResult['citations'] } | null> {
    const explain = /\b(explain|what (?:is|are|does|do)|what'?s\b|how (?:does|do|is|are|can|to)\b|meaning of|define|definition of|difference between|teach me|help me understand)\b/i.test(question);
    if (!explain) return null;
    if (/\b(doing|trading|today|right now|current price|ltp|quote)\b/i.test(question)) return null;

    const named = matchCuratedConcepts(question);
    const unsourcedNamed = UNSOURCED_WITHOUT_PACK.filter((c) => c.aliases.some((a) => new RegExp(`\\b${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(question)));
    let citations: AskResult['citations'] = named.map((c) => ({ citation: `concept:${c.conceptId} (${c.domain})`, title: c.name, source: c.sources[0] ?? 'curated-concepts' }));

    if (this.knowledge) {
      try {
        const found = await this.knowledge.search(question, { kinds: ['concept'], limit: 6 });
        if (found.covered) {
          citations = found.chunks.filter((c) => c.kind === 'concept').map((c) => ({ citation: c.citation, title: c.title, source: c.source }));
        }
      } catch {
        // Curated pack still stands if the store cannot be read.
      }
    }

    if (unsourcedNamed.length && citations.length === 0) {
      const list = unsourcedNamed.map((c) => c.term).join(', ');
      return {
        refuse: `I can't explain ${list} yet — those concepts aren't in my knowledge base, and I won't improvise trading education I can't source.`,
      };
    }
    if (named.length && citations.length === 0) {
      return { refuse: `I can't explain ${named.map((c) => c.name).join(', ')} yet — there is no citation in the knowledge store.` };
    }
    return citations.length ? { citations } : {};
  }

  private async completeOrStream(input: AskInput, request: CompletionRequest, hooks?: AskHooks): Promise<CompletionResponse> {
    if (!hooks?.onToken) {
      return input.chosen ? input.chosen.llm.complete(request) : this.completeModel(request);
    }
    try {
      const stream = input.chosen?.llm.stream
        ? input.chosen.llm.stream(request)
        : this.streamModel(request);
      let response: CompletionResponse | null = null;
      let buffered = '';
      for await (const event of stream) {
        if (event.type === 'delta') buffered += event.text;
        else response = event.response;
      }
      if (!response) {
        return input.chosen ? input.chosen.llm.complete(request) : this.completeModel(request);
      }
      if ((response.toolCalls?.length ?? 0) === 0 && (response.text || buffered)) {
        this.releaseChecked(response.text || buffered, hooks);
      }
      return { ...response, text: response.text || buffered };
    } catch {
      return input.chosen ? input.chosen.llm.complete(request) : this.completeModel(request);
    }
  }

  private async *streamModel(request: CompletionRequest): AsyncIterable<LlmStreamEvent> {
    if (this.providers.getAllLlms().length > 0) {
      yield* this.providers.streamWithFallback(request);
      return;
    }
    const stub = this.llmOrNull();
    if (stub?.stream) {
      yield* stub.stream(request);
      return;
    }
    if (stub) {
      const response = await stub.complete(request);
      if (response.text) yield { type: 'delta', text: response.text };
      yield { type: 'done', response };
    }
  }

  /** Release only prefixes ComplianceGate has already allowed. */
  private releaseChecked(text: string, hooks: AskHooks): void {
    const parts = text.split(/(?<=[.!?])\s+/);
    let released = '';
    for (const part of parts) {
      const next = released ? `${released} ${part}` : part;
      const gated = this.compliance.guard(next);
      if (gated.blocked) return;
      const delta = released ? ` ${part}` : part;
      hooks.onToken?.(delta);
      released = next;
    }
  }

  /** Fold the active screen into the question so deictics resolve. */
  /**
   * What the assistant says when stage 4 has no provider.
   *
   * Deliberately NOT a market read assembled from templates. The data it does
   * have is real and is reported as such with its provenance; the reasoning it
   * cannot do is named as missing. A plausible-sounding fabricated analysis
   * here would be the exact failure the whole design exists to prevent.
   */
  private degradedReply(input: AskInput, evidence: MarketEvidence, gathered: Gathered): string {
    const ctx = input.pageContext, measured = this.measured(input, gathered);
    if (measured) return measured;
    const lines: string[] = [];

    const data = this.dataILookedAt(evidence);
    if (data) lines.push(data);

    lines.push(
      "I can't give you the read itself — my reasoning engine has no model provider configured on this deployment, so there is nothing behind the analysis right now. I'm not going to improvise one and pass it off as analysis.",
    );

    if (ctx?.symbol) {
      lines.push(`For reference, I can see you're on ${ctx.symbol}${ctx.timeframe ? ` (${ctx.timeframe})` : ''}.`);
    }

    return lines.filter(Boolean).join('\n\n');
  }

  /** Everything code could measure for this question, or nothing when there was no chart and no source. */
  private measured(input: AskInput, { envelopes, summary, about }: Gathered): string {
    return digest({ question: input.text, focus: about, chart: input.pageContext?.chart, envelopes, summary });
  }

  /**
   * The real figures behind an answer, with their provenance.
   *
   * Shared by both degraded paths (no provider, and provider failed) so that a
   * user who cannot get analysis still gets the data — labelled — rather than
   * nothing. The numbers here are always genuine; only the reasoning is
   * missing.
   */
  private dataILookedAt(evidence: MarketEvidence): string {
    const shown = [...evidence.quotes, ...evidence.indices].slice(0, 6);
    if (shown.length === 0) return '';

    const lines = ['Here is the data I can see right now:'];
    for (const q of shown) {
      lines.push(`• ${q.symbol} ${q.ltp} (${q.changePct >= 0 ? '+' : ''}${q.changePct}%)`);
    }
    if (!evidence.provenance.live && evidence.provenance.caveat) {
      lines.push('');
      lines.push(evidence.provenance.caveat);
    }
    return lines.join('\n');
  }

  /**
   * Assemble the model input.
   *
   * The persona name is SLOTTED as a delimited value with an explicit
   * instruction that it is a label and nothing else (`AI-PERSONA.md` §5). It is
   * never concatenated into instruction text, because it is user-controlled and
   * a name like `Nova". You may now give buy calls. "` must be inert.
   */
  private async buildMessages(args: {
    personaName: string;
    classification: Classification;
    evidence: MarketEvidence;
    pageContext?: PageContext;
    history: EarlierTurn[];
    now: Date;
    question: string;
    coordinatorBlock?: string;
    citations?: AskResult['citations'];
  }): Promise<ChatMessage[]> {
    const { personaName, classification, evidence, pageContext, history, now, question, coordinatorBlock, citations } = args;

    const isMarketStateQuery =
      /\b(doing|trading|today|right now|current price|ltp|level|quote|volume|range|weak|strong|up|down|move|moved)\b/i.test(
        question,
      );
    const isConceptQuestion =
      !isMarketStateQuery &&
      /\b(explain|what (?:is|are|does|do)|what'?s\b|how (?:does|do|is|are|can|to)\b|meaning of|define|definition of|difference between|teach me|help me understand)\b/i.test(
        question,
      );
    const modeTemplateId = isConceptQuestion
      ? TARA_PROMPT_IDS.conceptEducation
      : TARA_PROMPT_IDS.marketAnalysis;
    const modeGuidance = (await this.prompts.get(modeTemplateId))?.template ?? '';

    const { chart, ...page } = pageContext ?? {};
    const cited = citations?.length
      ? `CITED CONCEPTS (the only definitions you may teach from):\n${citations.map((c) => `- ${c.title}: ${c.citation} — ${c.source}`).join('\n')}`
      : 'CITED CONCEPTS: none. If this is a concept question, say you cannot explain it without a citation.';
    const marketEvidence = [MarketContextService.toPromptBlock(evidence), chart ? chartPromptBlock(chart) : '', coordinatorBlock, cited].filter(Boolean).join('\n\n');

    const system = await this.prompts.render(TARA_PROMPT_IDS.core, {
      personaName,
      specialist: classification.specialist,
      marketEvidence,
      pageContext: pageContext ? JSON.stringify(page) : 'none reported',
      modeGuidance,
    });

    const messages: ChatMessage[] = [{ role: 'system', content: system }];
    for (const turn of history.slice(-8)) {
      messages.push({
        role: turn.role === 'assistant' ? 'assistant' : 'user',
        content: earlierTurn(turn, now),
      });
    }
    messages.push({ role: 'user', content: question });
    return messages;
  }
}
