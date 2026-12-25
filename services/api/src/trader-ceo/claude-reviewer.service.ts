import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TradeCandidate } from '@startova/strategy-core';
import { emitAgentActivity, emitAiCall, emitHeartbeat, estimateCostUsd } from '@startova/ai-core';
import { nextIstMidnight } from '../ai-usage/ai-usage.limits';
import { NewsService } from '../news/news.service';
import { PrismaService } from '../prisma/prisma.service';
import type { ContributorFinding } from './ceo-synthesis';
import {
  CLAUDE_PROMPT_VERSION,
  CLAUDE_REVIEW_SCHEMA,
  CLAUDE_REVIEW_SYSTEM,
  buildBriefing,
  claudeReviewerConfig,
  parseReview,
  type ClaudeBriefing,
  type ClaudeReviewerConfig,
  type Headline,
  type ParsedReview,
} from './claude-review';

/** The agent name Claude's reviews report under in the autonomous system's telemetry. */
export const CLAUDE_REVIEWER = 'claude-reviewer';
/** One attempt's ceiling. The SDK may retry once, so a review ends within about two of these. */
const REQUEST_TIMEOUT_MS = 90_000;

export interface ReviewSubject {
  decisionId: string;
  candidateId: string;
  candidate: TradeCandidate;
  contributors: ContributorFinding[];
}

interface Usage {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/** Claude answered (and was paid for), but not with a usable verdict. */
class UnusableReview extends Error {
  constructor(
    message: string,
    readonly usage: Usage,
    readonly refused: boolean,
  ) {
    super(message);
  }
}

/**
 * Asks Claude for its own verdict on each opportunity the Trader CEO decides
 * on, and records it beside the CEO's.
 *
 * RECORD ONLY. `reviewInBackground` returns nothing and is never awaited by
 * the observer pass, so a review can neither delay nor change a trade: not
 * the CEO's verdict, not an entry, not an exit.
 */
@Injectable()
export class ClaudeReviewerService {
  private readonly logger = new Logger(ClaudeReviewerService.name);
  /** Claims run one after another so two cannot both take the day's last place. */
  private claims: Promise<unknown> = Promise.resolve();
  private warned = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly news: NewsService,
  ) {}

  /** Fire and forget. Never throws, and no caller can wait on it. */
  reviewInBackground(subjects: ReviewSubject[], now: Date): void {
    void this.review(subjects, now).catch((err) => this.logger.error(`Claude review pass failed: ${message(err)}`));
  }

  /** The work behind `reviewInBackground`, awaitable for tests. */
  async review(subjects: ReviewSubject[], now: Date): Promise<void> {
    const config = claudeReviewerConfig();
    if (config.mode === 'off' || subjects.length === 0) return;
    if (!config.apiKey) {
      this.warnOnce('key', 'CLAUDE_REVIEWER_MODE is shadow but there is no CLAUDE_REVIEWER_API_KEY or ANTHROPIC_API_KEY; nothing is reviewed.');
      return;
    }
    const headlines = await this.headlines();
    await Promise.all(subjects.map((s) => this.reviewOne(s, headlines, config, now)));
  }

  private async reviewOne(s: ReviewSubject, headlines: Headline[] | null, config: ClaudeReviewerConfig, now: Date): Promise<void> {
    const briefing = buildBriefing({ now, candidate: s.candidate, contributors: s.contributors, headlines });
    if (!(await this.claim(s, briefing, config, now))) return;

    const symbol = s.candidate.symbol;
    emitAgentActivity(CLAUDE_REVIEWER, 'thinking', { detail: `${symbol}: reviewing ${s.candidate.setupName}` });
    const startedAt = Date.now();
    try {
      const { review, usage } = await this.ask(briefing, config);
      this.report(usage, startedAt, 'ok');
      await this.prisma.claudeTradeReview.update({
        where: { candidateId: s.candidateId },
        data: {
          status: 'DONE',
          verdict: review.verdict,
          confidence: review.confidence,
          summary: review.summary,
          supporting: review.supporting,
          opposing: review.opposing,
          ...usage,
          reviewedAt: new Date(),
        },
      });
      emitAgentActivity(CLAUDE_REVIEWER, 'done', { detail: `${symbol}: ${review.verdict} (recorded only)` });
      emitHeartbeat('api.claude-reviewer', 'ok', { detail: `${symbol}: ${review.verdict}` });
    } catch (err) {
      const usage = err instanceof UnusableReview ? err.usage : { model: config.model, inputTokens: 0, outputTokens: 0 };
      const error = message(err).slice(0, 500);
      const status = err instanceof UnusableReview && err.refused ? 'refused' : err instanceof Anthropic.APIConnectionTimeoutError ? 'timeout' : 'error';
      this.report(usage, startedAt, status, error);
      this.logger.warn(`Claude review of ${symbol} failed: ${error}`);
      emitAgentActivity(CLAUDE_REVIEWER, 'error', { detail: `${symbol}: no review` });
      emitHeartbeat('api.claude-reviewer', 'error', { error });
      await this.prisma.claudeTradeReview.update({
        where: { candidateId: s.candidateId },
        data: { status: 'FAILED', error, ...usage, reviewedAt: new Date() },
      });
    }
  }

  /**
   * Take one of today's places by writing the PENDING row BEFORE paying for a
   * call. The unique candidate id makes this safe across replicas; the queue
   * makes the day's count safe within this one.
   */
  private claim(s: ReviewSubject, briefing: ClaudeBriefing, config: ClaudeReviewerConfig, now: Date): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      const dayStart = new Date(nextIstMidnight(now).getTime() - 86_400_000);
      const used = await this.prisma.claudeTradeReview.count({ where: { requestedAt: { gte: dayStart } } });
      if (used >= config.dailyLimit) {
        this.warnOnce(`limit-${dayStart.toISOString()}`, `Claude has reviewed today's limit of ${config.dailyLimit}; the rest of the day is not reviewed.`);
        return false;
      }
      const { count } = await this.prisma.claudeTradeReview.createMany({
        data: [
          {
            candidateId: s.candidateId,
            decisionId: s.decisionId,
            symbol: s.candidate.symbol,
            status: 'PENDING',
            briefing: briefing as unknown as Prisma.InputJsonValue,
            promptVersion: CLAUDE_PROMPT_VERSION,
            requestedAt: now,
          },
        ],
        skipDuplicates: true,
      });
      return count === 1;
    };
    const mine = this.claims.then(run);
    this.claims = mine.catch(() => undefined);
    return mine;
  }

  private async ask(briefing: ClaudeBriefing, config: ClaudeReviewerConfig): Promise<{ review: ParsedReview; usage: Usage }> {
    const response = await this.client(config.apiKey as string).beta.messages.create({
      model: config.model,
      max_tokens: 16_000,
      // If a safety check declines the request, another Claude model answers in
      // the same call; `response.model` records which one did.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: CLAUDE_REVIEW_SYSTEM,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: CLAUDE_REVIEW_SCHEMA } },
      messages: [{ role: 'user', content: JSON.stringify(briefing) }],
    });
    const u = response.usage;
    const usage: Usage = {
      model: response.model,
      inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
      outputTokens: u.output_tokens,
    };
    if (response.stop_reason !== 'end_turn') {
      throw new UnusableReview(`no usable answer (${response.stop_reason})`, usage, response.stop_reason === 'refusal');
    }
    const text = response.content.filter((b) => b.type === 'text').at(-1)?.text ?? '';
    try {
      return { review: parseReview(text), usage };
    } catch (err) {
      throw new UnusableReview(message(err), usage, false);
    }
  }

  /** Overridden in tests; everything else in this class runs for real there. */
  protected client(apiKey: string): Pick<Anthropic, 'beta'> {
    return new Anthropic({ apiKey, timeout: REQUEST_TIMEOUT_MS, maxRetries: 1 });
  }

  private async headlines(): Promise<Headline[] | null> {
    try {
      return await this.news.headlines(60);
    } catch (err) {
      this.logger.warn(`news unreadable, reviewing without it: ${message(err)}`);
      return null;
    }
  }

  private report(usage: Usage, startedAt: number, status: 'ok' | 'error' | 'timeout' | 'refused', error?: string): void {
    emitAiCall({
      system: 'autonomous',
      agent: CLAUDE_REVIEWER,
      provider: 'anthropic',
      model: usage.model,
      promptTokens: usage.inputTokens,
      completionTokens: usage.outputTokens,
      costUsd: estimateCostUsd(usage.model, usage.inputTokens, usage.outputTokens),
      latencyMs: Date.now() - startedAt,
      status,
      error,
    });
  }

  private warnOnce(key: string, text: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.logger.warn(text);
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
