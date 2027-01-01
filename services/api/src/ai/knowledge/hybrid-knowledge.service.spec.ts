import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  HybridKnowledgeService,
  blendHybridScore,
  lexicalScore,
  tokenizeQuery,
} from './hybrid-knowledge.service';

describe('HybridKnowledgeService scoring helpers', () => {
  it('tokenizes informative keywords and drops stop words', () => {
    expect(tokenizeQuery('What is a Fair Value Gap and how does it work?')).toEqual([
      'fair',
      'value',
      'gap',
      'work',
    ]);
  });

  it('boosts exact title/alias matches deterministically', () => {
    const tokens = tokenizeQuery('liquidity sweep');
    const bodyOnly = lexicalScore(tokens, 'price dropped below a level and reversed');
    const titleHit = lexicalScore(tokens, 'liquidity sweep definition', ['Liquidity Sweep']);
    expect(titleHit).toBeGreaterThan(bodyOnly);
  });

  it('blends vector and lexical scores and reports mode accurately', () => {
    expect(blendHybridScore(0.8, 0.6).mode).toBe('hybrid');
    expect(blendHybridScore(0.7, 0).mode).toBe('vector');
    expect(blendHybridScore(null, 0.5).mode).toBe('lexical');
  });
});

describe('HybridKnowledgeService search & embedding backfill', () => {
  it('returns covered=false when nothing meets the threshold', async () => {
    const prisma = {
      $queryRaw: vi.fn(async () => []),
      conceptNode: { findMany: vi.fn(async () => []) },
      dailyIntelligenceBrief: { findMany: vi.fn(async () => []) },
      decisionRecord: { findMany: vi.fn(async () => []) },
    } as unknown as PrismaService;

    const svc = new HybridKnowledgeService(prisma);
    const res = await svc.search('obscure quantum banana metric', { minScore: 0.4 });
    expect(res.covered).toBe(false);
    expect(res.chunks).toEqual([]);
    expect(res.note).toMatch(/not covered/i);
  });

  it('returns a cited fair-value-gap definition from the in-repo pack when ConceptNode is empty', async () => {
    const prisma = {
      $queryRaw: vi.fn(async () => []),
      conceptNode: { findMany: vi.fn(async () => []) },
      dailyIntelligenceBrief: { findMany: vi.fn(async () => []) },
      decisionRecord: { findMany: vi.fn(async () => []) },
    } as unknown as PrismaService;

    const svc = new HybridKnowledgeService(prisma);
    const res = await svc.search('what is a fair value gap', { kinds: ['concept'] });
    expect(res.covered).toBe(true);
    expect(res.chunks[0]?.citation).toMatch(/fair-value-gap/);
    expect(res.chunks[0]?.source).toMatch(/fvg\.ts/);
  });

  it('combines pgvector similarity and lexical matches into hybrid citations', async () => {
    const prisma = {
      $queryRaw: vi.fn(async () => [{ id: 'c1', sim: 0.88 }]),
      conceptNode: {
        findMany: vi.fn(async () => [
          {
            id: 'c1',
            conceptId: 'liquidity-sweep',
            name: 'Liquidity Sweep',
            domain: 'structure',
            aliases: ['stop hunt'],
            summary: 'Price briefly probes beyond a prior high/low and snaps back.',
            explainer: 'A liquidity sweep occurs when resting stops are triggered and price quickly rejects.',
            sources: ['curated-ontology'],
            updatedAt: new Date('2026-12-01T00:00:00Z'),
          },
        ]),
      },
      dailyIntelligenceBrief: { findMany: vi.fn(async () => []) },
      decisionRecord: { findMany: vi.fn(async () => []) },
    } as unknown as PrismaService;

    const svc = new HybridKnowledgeService(prisma);
    (svc as unknown as { embedQuery: () => Promise<{ vector: number[]; model: string; dim: number }> }).embedQuery =
      vi.fn(async () => ({ vector: [0.1, 0.2], model: 'test-embed', dim: 2 }));

    const res = await svc.search('liquidity sweep', { kinds: ['concept'] });
    expect(res.covered).toBe(true);
    expect(res.matchMode).toBe('hybrid');
    expect(res.chunks[0]?.citation).toBe('concept:liquidity-sweep (structure)');
  });

  it('returns no_provider gracefully from embedMissingConcepts when no embedder exists', async () => {
    const prisma = {} as PrismaService;
    const svc = new HybridKnowledgeService(prisma);
    (svc as unknown as { providers: { getEmbedding: () => never } }).providers = {
      getEmbedding: () => {
        throw new Error('no embedding provider');
      },
    };
    const res = await svc.embedMissingConcepts(10);
    expect(res).toEqual({ status: 'no_provider', embedded: 0 });
  });
});

