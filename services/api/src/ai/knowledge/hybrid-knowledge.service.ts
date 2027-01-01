import { Injectable, Logger } from '@nestjs/common';
import {
  createProviderManager,
  loadProvidersConfigFromEnv,
  type ProviderManager,
} from '@startova/ai-core';
import { PrismaService } from '../../prisma/prisma.service';
import { CURATED_CONCEPTS, matchCuratedConcepts, type CuratedConcept } from './curated-concepts';

export type KnowledgeKind = 'concept' | 'prior_analysis';

export interface RetrievedChunk {
  id: string;
  kind: KnowledgeKind;
  title: string;
  source: string;
  snippet: string;
  asOf: string | null;
  score: number;
  matchMode: 'hybrid' | 'vector' | 'lexical';
  citation: string;
}

export interface KnowledgeSearchResult {
  query: string;
  covered: boolean;
  matchMode: 'hybrid' | 'vector' | 'lexical' | 'none';
  minScore: number;
  chunks: RetrievedChunk[];
  note?: string;
}

const DEFAULT_MIN_SCORE = 0.25;
const STOP_WORDS = new Set([
  'is', 'it', 'an', 'in', 'on', 'at', 'of', 'to', 'or', 'be', 'as', 'by', 'do', 'if',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'when', 'where',
  'how', 'why', 'does', 'are', 'was', 'were', 'have', 'has', 'had', 'into',
  'about', 'mean', 'explain', 'tell', 'show', 'give', 'can', 'you', 'your',
]);

/**
 * Tokenize a query into informative lowercase terms for deterministic lexical scoring.
 */
export function tokenizeQuery(query: string): string[] {
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const raw of query.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 2 || STOP_WORDS.has(raw) || seen.has(raw)) continue;
    seen.add(raw);
    tokens.push(raw);
  }
  return tokens.slice(0, 12);
}

/**
 * Deterministic overlap score in [0, 1] between query tokens and a text document.
 */
export function lexicalScore(queryTokens: string[], haystack: string, boostTerms: string[] = []): number {
  if (queryTokens.length === 0) return 0;
  const lower = haystack.toLowerCase();
  const boostLower = boostTerms.join(' ').toLowerCase();
  let matched = 0;
  let bonus = 0;
  for (const tok of queryTokens) {
    if (boostLower.includes(tok)) {
      matched += 1;
      bonus += 0.25;
    } else if (lower.includes(tok)) {
      matched += 1;
    }
  }
  const base = matched / queryTokens.length;
  return Math.min(1, Number((base + bonus / queryTokens.length).toFixed(4)));
}

/**
 * Merge vector and lexical scores using a simple bounded reciprocal/weighted blend.
 */
export function blendHybridScore(vectorSim: number | null, lexScore: number): {
  score: number;
  mode: 'hybrid' | 'vector' | 'lexical';
} {
  if (vectorSim !== null && lexScore > 0) {
    return {
      score: Number(Math.min(1, 0.65 * vectorSim + 0.35 * lexScore).toFixed(4)),
      mode: 'hybrid',
    };
  }
  if (vectorSim !== null) {
    return { score: Number(Math.max(0, Math.min(1, vectorSim)).toFixed(4)), mode: 'vector' };
  }
  return { score: Number(Math.max(0, Math.min(1, lexScore)).toFixed(4)), mode: 'lexical' };
}

function toVectorLiteral(vec: number[]): string | null {
  if (vec.length === 0 || !vec.every((n) => Number.isFinite(n))) return null;
  return `[${vec.map((n) => Number(n.toFixed(6))).join(',')}]`;
}

/**
 * Phase 3: Customer-safe Hybrid RAG over structured StartOva database tables.
 *
 * IMPORTANT SECURITY BOUNDARY:
 * This service intentionally does NOT read the private operator Obsidian vault
 * (`services/api/src/knowledge/knowledge.service.ts` / `knowledge/`). It reads
 * only customer-safe canonical tables:
 *   - `ConceptNode` (`status = 'canonical'`, supports `pgvector` `<=>` when embedded)
 *   - `DecisionRecord` (public structure evidence only; strips `zoneId`)
 * Admin-only `DailyIntelligenceBrief` is intentionally EXCLUDED because its
 * narrative embeds internal Trader CEO verdict and autonomous setup counts.
 */
@Injectable()
export class HybridKnowledgeService {
  private readonly log = new Logger(HybridKnowledgeService.name);
  private readonly providers: ProviderManager;
  private curatedIngested = false;

  constructor(private readonly prisma: PrismaService) {
    this.providers = createProviderManager(loadProvidersConfigFromEnv());
  }

  /**
   * Write the in-repo cited pack into ConceptNode when a row is missing.
   * Existing operator/YAML rows are left alone. Safe to call from search:
   * a missing table or a test double without upsert is ignored.
   */
  async ingestCuratedConcepts(): Promise<number> {
    if (this.curatedIngested) return 0;
    this.curatedIngested = true;
    const upsert = (this.prisma as { conceptNode?: { upsert?: unknown } }).conceptNode?.upsert;
    if (typeof upsert !== 'function') return 0;
    let written = 0;
    for (const concept of CURATED_CONCEPTS) {
      try {
        await this.prisma.conceptNode.upsert({
          where: { conceptId: concept.conceptId },
          create: rowFromCurated(concept),
          update: {},
        });
        written++;
      } catch (err) {
        this.log.warn(`curated concept ingest skipped for ${concept.conceptId}: ${String(err)}`);
      }
    }
    return written;
  }

  protected async embedQuery(text: string): Promise<{ vector: number[]; model: string; dim: number } | null> {
    try {
      const embedder = this.providers.getEmbedding();
      const res = await embedder.embed({ texts: [text], inputType: 'query' });
      const vector = res.embeddings[0];
      if (
        !vector?.length ||
        !Number.isInteger(res.dimensions) ||
        res.dimensions <= 0 ||
        vector.length !== res.dimensions ||
        !vector.every((n) => Number.isFinite(n))
      ) {
        return null;
      }
      return { vector, model: res.servedBy.model, dim: res.dimensions };
    } catch {
      // No embedding provider configured or provider unavailable — fall back cleanly to lexical.
      return null;
    }
  }

  async search(
    query: string,
    opts: { kinds?: KnowledgeKind[]; limit?: number; minScore?: number } = {},
  ): Promise<KnowledgeSearchResult> {
    const cleanQuery = query.trim().slice(0, 400);
    const limit = Math.min(Math.max(1, Math.floor(opts.limit ?? 6)), 12);
    const minScore = opts.minScore ?? DEFAULT_MIN_SCORE;
    const kinds = new Set<KnowledgeKind>(
      opts.kinds?.length ? opts.kinds : ['concept', 'prior_analysis'],
    );
    const tokens = tokenizeQuery(cleanQuery);

    await this.ingestCuratedConcepts();

    if (!cleanQuery || tokens.length === 0) {
      return {
        query: cleanQuery,
        covered: false,
        matchMode: 'none',
        minScore,
        chunks: [],
        note: 'Query did not contain searchable keywords.',
      };
    }

    const candidates: RetrievedChunk[] = [];
    let usedVector = false;

    if (kinds.has('concept')) {
      const conceptHits = await this.searchConcepts(cleanQuery, tokens, limit);
      if (conceptHits.usedVector) usedVector = true;
      candidates.push(...conceptHits.chunks);
    }

    if (kinds.has('prior_analysis')) {
      candidates.push(...(await this.searchDecisionRecords(tokens, limit)));
    }

    const ranked = candidates
      .filter((c) => c.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    if (ranked.length === 0) {
      return {
        query: cleanQuery,
        covered: false,
        matchMode: 'none',
        minScore,
        chunks: [],
        note: 'Not covered in StartOva’s curated knowledge base or stored briefs above the similarity threshold.',
      };
    }

    const matchMode = usedVector
      ? ranked.some((c) => c.matchMode === 'hybrid')
        ? 'hybrid'
        : 'vector'
      : 'lexical';

    return {
      query: cleanQuery,
      covered: true,
      matchMode,
      minScore,
      chunks: ranked,
    };
  }

  private async searchConcepts(
    query: string,
    tokens: string[],
    limit: number,
  ): Promise<{ chunks: RetrievedChunk[]; usedVector: boolean }> {
    const vectorScores = new Map<string, number>();
    let usedVector = false;

    // 1. Optional pgvector cosine similarity when an embedding provider is configured.
    const qEmb = await this.embedQuery(query);
    if (qEmb) {
      try {
        const vecLiteral = toVectorLiteral(qEmb.vector);
        if (vecLiteral) {
          const rows = await this.prisma.$queryRaw<Array<{ id: string; sim: number }>>`
            SELECT id, 1 - (embedding <=> ${vecLiteral}::vector) AS sim
            FROM "ConceptNode"
            WHERE status = 'canonical'
              AND embedding IS NOT NULL
              AND "embeddingDim" = ${qEmb.dim}
              AND "embeddingModel" = ${qEmb.model}
            ORDER BY embedding <=> ${vecLiteral}::vector
            LIMIT ${Math.max(limit * 2, 10)}
          `;
          for (const r of rows) {
            if (typeof r.sim === 'number' && Number.isFinite(r.sim)) {
              vectorScores.set(r.id, r.sim);
              usedVector = true;
            }
          }
        }
      } catch (err) {
        this.log.warn(`ConceptNode pgvector search unavailable, falling back to lexical: ${String(err)}`);
      }
    }

    // 2. Bounded lexical read over canonical ConceptNode rows.
    let rows: Array<{
      id: string;
      conceptId: string;
      name: string;
      domain: string;
      aliases: string[];
      summary: string;
      explainer: string;
      sources: string[];
      updatedAt: Date;
    }> = [];
    try {
      const orTerms = tokens.slice(0, 6).flatMap((tok) => [
        { name: { contains: tok, mode: 'insensitive' as const } },
        { summary: { contains: tok, mode: 'insensitive' as const } },
        { explainer: { contains: tok, mode: 'insensitive' as const } },
      ]);
      const idList = Array.from(vectorScores.keys());
      rows = await this.prisma.conceptNode.findMany({
        where: {
          status: 'canonical',
          OR: [...orTerms, ...(idList.length ? [{ id: { in: idList } }] : [])],
        },
        select: {
          id: true,
          conceptId: true,
          name: true,
          domain: true,
          aliases: true,
          summary: true,
          explainer: true,
          sources: true,
          updatedAt: true,
        },
        take: Math.max(limit * 3, 15),
      });
    } catch (err) {
      this.log.warn(`ConceptNode lexical read failed: ${String(err)}`);
      rows = [];
    }

    const chunks: RetrievedChunk[] = rows.map((row) => {
      const lex = lexicalScore(tokens, `${row.name} ${row.summary} ${row.explainer}`, [
        row.name,
        row.conceptId,
        ...row.aliases,
      ]);
      const vecSim = vectorScores.get(row.id) ?? null;
      const blended = blendHybridScore(vecSim, lex);
      const snippet = (row.explainer || row.summary).slice(0, 420);
      return {
        id: row.conceptId,
        kind: 'concept',
        title: row.name,
        source: row.sources[0] ?? 'concept-ontology',
        snippet,
        asOf: row.updatedAt.toISOString(),
        score: blended.score,
        matchMode: blended.mode,
        citation: `concept:${row.conceptId} (${row.domain})`,
      };
    });

    const seen = new Set(chunks.map((c) => c.id));
    for (const concept of matchCuratedConcepts(query)) {
      if (seen.has(concept.conceptId)) continue;
      const lex = lexicalScore(tokens, `${concept.name} ${concept.summary} ${concept.explainer} ${concept.definition}`, [
        concept.name,
        concept.conceptId,
        ...concept.aliases,
      ]);
      chunks.push({
        id: concept.conceptId,
        kind: 'concept',
        title: concept.name,
        source: concept.sources[0] ?? 'curated-concepts',
        snippet: (concept.explainer || concept.definition).slice(0, 420),
        asOf: null,
        score: Math.max(lex, 0.6),
        matchMode: 'lexical',
        citation: `concept:${concept.conceptId} (${concept.domain})`,
      });
    }

    return { chunks, usedVector };
  }

  private async searchDecisionRecords(tokens: string[], limit: number): Promise<RetrievedChunk[]> {
    try {
      const upperTokens = tokens.map((t) => t.toUpperCase());
      const rows = await this.prisma.decisionRecord.findMany({
        where: {
          OR: [
            { symbol: { in: upperTokens } },
            ...tokens.slice(0, 4).map((t) => ({ summary: { contains: t, mode: 'insensitive' as const } })),
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: Math.max(limit * 2, 12),
        // Explicitly omit zoneId (server-only) and never include any price/order field.
        select: {
          id: true,
          recordKey: true,
          symbol: true,
          side: true,
          state: true,
          summary: true,
          ruleVersion: true,
          candleAt: true,
        },
      });

      return rows.map((row) => {
        const score = lexicalScore(tokens, `${row.symbol} ${row.side} ${row.state} ${row.summary}`, [
          row.symbol,
        ]);
        return {
          id: row.id,
          kind: 'prior_analysis' as const,
          title: `${row.symbol} (${row.side}) — ${row.state}`,
          source: 'decision-record',
          snippet: row.summary.slice(0, 320),
          asOf: row.candleAt.toISOString(),
          score,
          matchMode: 'lexical' as const,
          citation: `decision:${row.recordKey}@${row.ruleVersion}`,
        };
      });
    } catch (err) {
      this.log.warn(`DecisionRecord search failed: ${String(err)}`);
      return [];
    }
  }

  /**
   * Incremental embedding backfill for canonical `ConceptNode` rows.
   * Safe to invoke from a CLI script or admin trigger: returns `no_provider`
   * when no embedding API key is configured.
   */
  async embedMissingConcepts(batchSize = 25): Promise<{
    status: 'ok' | 'no_provider' | 'empty';
    embedded: number;
    model?: string;
    dim?: number;
  }> {
    let embedder;
    try {
      embedder = this.providers.getEmbedding();
    } catch {
      return { status: 'no_provider', embedded: 0 };
    }

    const safeBatch = Math.min(Math.max(1, Math.floor(Number(batchSize) || 25)), 100);
    const missing = await this.prisma.$queryRaw<
      Array<{ id: string; name: string; summary: string; explainer: string }>
    >`
      SELECT id, name, summary, explainer
      FROM "ConceptNode"
      WHERE status = 'canonical' AND embedding IS NULL
      ORDER BY "updatedAt" DESC
      LIMIT ${safeBatch}
    `;
    if (missing.length === 0) return { status: 'empty', embedded: 0 };

    const texts = missing.map((m) => `${m.name}\n${m.summary}\n${m.explainer}`.slice(0, 2000));
    const res = await embedder.embed({ texts, inputType: 'document' });
    if (!Number.isInteger(res.dimensions) || res.dimensions <= 0) {
      return { status: 'no_provider', embedded: 0 };
    }

    let embedded = 0;
    for (let i = 0; i < missing.length; i++) {
      const vec = res.embeddings[i];
      if (!vec?.length || vec.length !== res.dimensions) continue;
      const literal = toVectorLiteral(vec);
      if (!literal) continue;
      await this.prisma.$executeRaw`
        UPDATE "ConceptNode"
        SET embedding = ${literal}::vector,
            "embeddingModel" = ${res.servedBy.model},
            "embeddingDim" = ${res.dimensions}
        WHERE id = ${missing[i]!.id}
      `;
      embedded++;
    }

    return { status: 'ok', embedded, model: res.servedBy.model, dim: res.dimensions };
  }
}

function rowFromCurated(concept: CuratedConcept) {
  return {
    conceptId: concept.conceptId,
    domain: concept.domain,
    name: concept.name,
    aliases: concept.aliases,
    status: 'canonical',
    maturity: 'established',
    confidence: 0.9,
    summary: concept.summary,
    definition: concept.definition,
    explainer: concept.explainer,
    sources: concept.sources,
    tags: ['curated', 'engine-detected'],
    origin: 'canonical',
    sourcePath: `in-repo-curated/${concept.conceptId}`,
  };
}
