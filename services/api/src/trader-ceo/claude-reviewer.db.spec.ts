/**
 * Claude's reviewer against a real Postgres and the real SDK, with only the
 * network replaced: what it sends, what it stores, and that it can neither
 * change a verdict nor be paid for twice.
 *
 * Runs only with TEST_DATABASE_URL, and refuses the shared development
 * database. Every row it touches is on the made-up symbol CLAUDETEST.
 */
import Anthropic from '@anthropic-ai/sdk';
import { PrismaClient } from '@prisma/client';
import type { TradeCandidate } from '@startova/strategy-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NewsService } from '../news/news.service';
import { ExecutionControlService } from '../paper-execution/execution-control.service';
import { PrismaService } from '../prisma/prisma.service';
import { ClaudeReviewerService, type ReviewSubject } from './claude-reviewer.service';
import type { LayerAClient } from './layer-a.client';
import { TraderCeoQueryService } from './trader-ceo-query.service';
import { TraderCeoService } from './trader-ceo.service';

const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(DATABASE_URL)) {
  throw new Error('claude-reviewer.db.spec refuses to run against port 5433 (the shared development database).');
}

const SYMBOL = 'CLAUDETEST';
/** A day no other row is on, so the daily count is this file's own. */
const NOW = new Date('2031-03-10T05:30:00.000Z');
const ANSWER = { verdict: 'REJECT', confidence: 64, summary: 'Resistance is too close.', supporting: ['trend up'], opposing: ['target above resistance'] };

let prisma: PrismaService;
let sent: Array<Record<string, any>> = [];
let reply: (n: number) => Response;

const answered = (text: string, over: object = {}) =>
  Response.json({
    id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: 'end_turn', stop_sequence: null,
    content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text }],
    usage: { input_tokens: 1200, output_tokens: 300 },
    ...over,
  });

class TestReviewer extends ClaudeReviewerService {
  protected client(apiKey: string) {
    return new Anthropic({
      apiKey,
      maxRetries: 0,
      fetch: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)));
        return reply(sent.length);
      },
    });
  }
}

const news = { headlines: async () => [{ title: 'Index steady', publisher: 'Wire', publishedAt: '2031-03-10T05:00:00.000Z' }] } as unknown as NewsService;
const layerA = { latest: async () => ({ runs: new Map(), failure: 'unconfigured' as const }) } as unknown as LayerAClient;

const candidate = {
  market: 'INDIA', symbol: SYMBOL, timeframe: '15m', setupId: 'orb', setupName: 'Opening range breakout', direction: 'long', quality: 80, regime: 'trending', accepted: true,
  confirmed: [{ ruleId: 'r1', note: 'broke the range' }], unmet: [], features: { lastPrice: 100, resistance: 101 },
  plan: { entry: 100, stop: 99, target: 103, plannedRR: 3 },
} as unknown as TradeCandidate;
const subject = (id: string): ReviewSubject => ({ decisionId: `d-${id}`, candidateId: id, candidate, contributors: [] });

async function cleanup() {
  await prisma.claudeTradeReview.deleteMany({ where: { symbol: SYMBOL } });
  await prisma.traderCeoDecision.deleteMany({ where: { symbol: SYMBOL } });
  await prisma.autonomousScan.deleteMany({ where: { symbol: SYMBOL } });
}

describe.skipIf(!DATABASE_URL)('ClaudeReviewerService (real Postgres)', () => {
  let reviewer: TestReviewer;
  const row = (candidateId: string) => prisma.claudeTradeReview.findUnique({ where: { candidateId } });

  beforeAll(() => {
    prisma = new PrismaClient({ datasources: { db: { url: DATABASE_URL } } }) as unknown as PrismaService;
  });
  beforeEach(async () => {
    await cleanup();
    sent = [];
    reply = () => answered(JSON.stringify(ANSWER));
    process.env.CLAUDE_REVIEWER_MODE = 'shadow';
    process.env.CLAUDE_REVIEWER_API_KEY = 'test-key';
    delete process.env.CLAUDE_REVIEWER_DAILY_LIMIT;
    reviewer = new TestReviewer(prisma, news);
  });
  afterAll(async () => {
    if (DATABASE_URL) {
      await cleanup();
      await prisma.$disconnect();
    }
    for (const k of ['CLAUDE_REVIEWER_MODE', 'CLAUDE_REVIEWER_API_KEY', 'CLAUDE_REVIEWER_DAILY_LIMIT', 'TRADER_CEO_MODE']) delete process.env[k];
  });

  it('sends the briefing and stores the answer with what it cost', async () => {
    await reviewer.review([subject('c1')], NOW);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ model: 'claude-opus-5-6', fallbacks: 'default', output_config: { effort: 'medium', format: { type: 'json_schema' } } });
    const briefing = JSON.parse(sent[0].messages[0].content);
    expect(briefing).toMatchObject({ setup: { symbol: SYMBOL, direction: 'long' }, plan: { entry: 100, target: 103 }, headlines: [{ title: 'Index steady' }] });
    expect(await row('c1')).toMatchObject({ status: 'DONE', verdict: 'REJECT', confidence: 64, opposing: ANSWER.opposing, briefing, model: 'claude-opus-5-6', inputTokens: 1200, outputTokens: 300 });
  });

  it('does nothing when off or without a key', async () => {
    process.env.CLAUDE_REVIEWER_MODE = 'off';
    await reviewer.review([subject('c1')], NOW);
    process.env.CLAUDE_REVIEWER_MODE = 'shadow';
    const shared = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    process.env.CLAUDE_REVIEWER_API_KEY = '';
    await reviewer.review([subject('c1')], NOW);
    if (shared !== undefined) process.env.ANTHROPIC_API_KEY = shared;
    expect(sent).toHaveLength(0);
    expect(await row('c1')).toBeNull();
  });

  it('pays once per candidate, even when two replicas see it together', async () => {
    const other = new TestReviewer(prisma, news);
    await Promise.all([reviewer.review([subject('c1')], NOW), other.review([subject('c1')], NOW)]);
    await reviewer.review([subject('c1')], NOW);
    expect(sent).toHaveLength(1);
  });

  it('stops at the daily limit even when setups arrive together', async () => {
    process.env.CLAUDE_REVIEWER_DAILY_LIMIT = '2';
    await reviewer.review(['c1', 'c2', 'c3', 'c4'].map(subject), NOW);
    expect(sent).toHaveLength(2);
    // The next India day starts at 18:30 UTC.
    await reviewer.review([subject('c5')], new Date('2031-03-10T18:29:00.000Z'));
    expect(sent).toHaveLength(2);
    await reviewer.review([subject('c5')], new Date('2031-03-10T18:31:00.000Z'));
    expect(sent).toHaveLength(3);
  });

  it.each<[string, () => Response, number]>([
    ['a refusal', () => answered('', { stop_reason: 'refusal', content: [] }), 1200],
    ['an answer that broke the schema', () => answered(JSON.stringify(ANSWER), { stop_reason: 'schema_enforcement_failed' }), 1200],
    ['an out-of-range confidence', () => answered(JSON.stringify({ ...ANSWER, confidence: 900 })), 1200],
    ['an API error', () => Response.json({ type: 'error', error: { type: 'authentication_error', message: 'bad key' } }, { status: 401 }), 0],
  ])('records %s as failed, with no verdict', async (_name, response, tokens) => {
    reply = response;
    await reviewer.review([subject('c1')], NOW);
    expect(await row('c1')).toMatchObject({ status: 'FAILED', verdict: null, inputTokens: tokens, error: expect.any(String) });
  });

  it('never delays or changes the CEO: the verdict is back while Claude is still thinking, and the same if Claude fails', async () => {
    const scan = await prisma.autonomousScan.create({
      data: { market: 'INDIA', symbol: SYMBOL, venue: 'NSE', timeframe: '15m', status: 'SCANNED', brainVersion: 'test', scannedAt: NOW, signalBarAt: NOW },
    });
    const c = await prisma.autonomousCandidate.create({
      data: {
        scanId: scan.id, market: 'INDIA', symbol: SYMBOL, venue: 'NSE', timeframe: '15m', decidedAt: NOW, signalBarAt: NOW, setupId: 'orb', setupName: 'ORB', setupVersion: '1',
        archetype: 'breakout', brainVersion: 'test', bias: 'bullish', direction: 'long', quality: 80, accepted: true, features: {}, confirmed: [], unmet: [], invalidated: [], explanation: 'test',
      },
    });
    const decide = async (claude?: ClaudeReviewerService) => {
      const verdicts = await new TraderCeoService(prisma, new ExecutionControlService(prisma), layerA, undefined, claude).deliberate(
        { scanId: scan.id, symbol: SYMBOL, venue: 'NSE' }, [{ candidateId: c.id, candidate }], NOW,
      );
      const { decisionId, ...verdict } = verdicts.get(c.id)!;
      return { decisionId, verdict };
    };
    const without = await decide();
    await prisma.traderCeoDecision.deleteMany({ where: { symbol: SYMBOL } });

    let release: () => void = () => undefined;
    class Slow extends TestReviewer {
      protected client(apiKey: string) {
        const waiting = new Promise<void>((r) => (release = r));
        return new Anthropic({ apiKey, maxRetries: 0, fetch: async () => { await waiting; return answered(JSON.stringify(ANSWER)); } });
      }
    }
    const withClaude = await decide(new Slow(prisma, news));
    expect(withClaude.verdict).toEqual(without.verdict);
    await expect.poll(async () => (await row(c.id))?.status).toBe('PENDING');
    release();
    await expect.poll(async () => (await row(c.id))?.status).toBe('DONE');

    // The console then shows the two side by side and scores the settled setup.
    // Measured as a difference: the scorecard covers every symbol in the database.
    const query = new TraderCeoQueryService(prisma);
    const before = (await query.claude(NOW)).comparison;
    await prisma.autonomousOutcome.create({ data: { candidateId: c.id, status: 'STOP_HIT', actualR: -1 } });
    const listed = (await query.list({ symbol: SYMBOL })).items[0];
    expect(listed).toMatchObject({ id: withClaude.decisionId, claude: { status: 'DONE', verdict: 'REJECT', confidence: 64 } });
    const status = await query.claude(NOW);
    expect(status).toMatchObject({ mode: 'shadow', hasKey: true, last24h: { DONE: 1 }, comparison: { resolved: before.resolved + 1, claude: before.claude } });
    expect(status.comparison.everySetup.totalR).toBeCloseTo(before.everySetup.totalR - 1);
    expect(JSON.stringify(status)).not.toContain('test-key');

    await prisma.claudeTradeReview.deleteMany({ where: { symbol: SYMBOL } });
    await prisma.traderCeoDecision.deleteMany({ where: { symbol: SYMBOL } });
    reply = () => Response.json({ type: 'error', error: { type: 'api_error', message: 'down' } }, { status: 500 });
    expect((await decide(reviewer)).verdict).toEqual(without.verdict);
    await expect.poll(async () => (await row(c.id))?.status).toBe('FAILED');
  });
});
