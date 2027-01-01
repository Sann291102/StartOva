/**
 * Curated, cited concept definitions for Tara's teaching path.
 *
 * `knowledge-base/` is gitignored and lives outside this repository, so a
 * fresh checkout cannot seed ConceptNode from YAML. These rows are the
 * in-repo pack the hybrid knowledge store uses until (and unless) the
 * operator corpus is present. Every definition matches what the engine
 * actually detects, and every row names the file a reader can check.
 *
 * Concepts the engine does not detect (liquidity void, premium/discount as
 * ICT zones, SMC/ICT as a school) are omitted on purpose: without a
 * citation, Tara still refuses.
 */

export interface CuratedConcept {
  conceptId: string;
  name: string;
  domain: string;
  aliases: string[];
  summary: string;
  definition: string;
  explainer: string;
  sources: string[];
}

export const CURATED_CONCEPTS: readonly CuratedConcept[] = [
  {
    conceptId: 'fair-value-gap',
    name: 'Fair Value Gap',
    domain: 'price-action',
    aliases: ['fvg', 'fair value gap', 'imbalance', 'fair value gaps'],
    summary: 'Three consecutive candles where the first and third do not overlap, leaving a skipped band of prices.',
    definition:
      'A fair value gap is arithmetic on three consecutive candles. Bullish: the first candle\'s high is below the third candle\'s low, so the gap runs from that high up to that low. Bearish: the first candle\'s low is above the third candle\'s high. The middle candle is the displacement that skipped the band. Detection reports every gap; size filters are applied only when something is drawn.',
    explainer:
      'StartOva treats a fair value gap as a description of where price moved quickly, not as a trade signal. The detector is in apps/web/src/lib/charts/fvg.ts: bullish when a.high < c.low, bearish when a.low > c.high. A later bar can trade back into the band (mitigated) or through it (filled). Nothing here ranks, scores, or suggests a direction.',
    sources: [
      'apps/web/src/lib/charts/fvg.ts — Fair Value Gap detection',
      'StartOva learning curriculum, market structure / price action',
    ],
  },
  {
    conceptId: 'break-of-structure',
    name: 'Break of Structure',
    domain: 'market-structure',
    aliases: ['bos', 'break of structure'],
    summary: 'The first close beyond the last swing in the direction of the existing trend.',
    definition:
      'A break of structure is a continuation: in an uptrend, the first candle that closes above the last swing high; in a downtrend, the first candle that closes below the last swing low. A wick beyond the level that closes back inside is not a break. The break is the first such close, not a later one.',
    explainer:
      'The learning curriculum states the rule as "the first candle that closes above/below the swing level" and that a wick does not count (services/api/src/learning/curriculum/questions/structure.ts). Chart studies record the earlier turn that broke and the close that did it (apps/web/src/lib/charts/studies/structure.ts). strategy-core distinguishes this continuation from a change of character.',
    sources: [
      'services/api/src/learning/curriculum/questions/structure.ts — BOS vs CHoCH',
      'packages/strategy-core/src/market-structure.ts — analyseStructure',
      'apps/web/src/lib/charts/studies/structure.ts — BOS finder',
    ],
  },
  {
    conceptId: 'change-of-character',
    name: 'Change of Character',
    domain: 'market-structure',
    aliases: ['choch', 'ch-och', 'change of character'],
    summary: 'The first close beyond a swing against the existing trend.',
    definition:
      'A change of character is the earliest structural evidence that the prior sequence may be ending: in an uptrend, a close below the last higher low; in a downtrend, a close above the last lower high. It is not a break of structure, which continues the trend. Wicks do not count.',
    explainer:
      'packages/strategy-core/src/market-structure.ts keeps break of structure and change of character apart because they mean opposite things despite looking similar on a chart. The learning item ms-bos-vs-choch uses the same rule: CHoCH is "the first close beyond a swing against the trend".',
    sources: [
      'packages/strategy-core/src/market-structure.ts — change-of-character',
      'services/api/src/learning/curriculum/questions/structure.ts — classifyBreak',
      'apps/web/src/lib/charts/studies/structure.ts — CHoCH finder',
    ],
  },
  {
    conceptId: 'market-structure-shift',
    name: 'Market Structure Shift',
    domain: 'market-structure',
    aliases: ['mss', 'market structure shift'],
    summary: 'On StartOva, a structure shift is the recorded change of character: a close against the prior swing sequence.',
    definition:
      'StartOva does not run a separate MSS detector. The engine records a change of character when a close goes against the order of the turns. Questions about a market structure shift are answered from that same cited rule, not from an unsourced ICT glossary.',
    explainer:
      'If a chart shows CHoCH, that is the structure shift the engine measured. Ask Tara to analyse the symbol for the measured swings, or read the CHoCH definition. No additional MSS threshold exists in this repository.',
    sources: [
      'packages/strategy-core/src/market-structure.ts — StructureEventKind includes change-of-character',
      'apps/web/src/lib/charts/studies/structure.ts — CHoCH finder',
    ],
  },
  {
    conceptId: 'order-block',
    name: 'Order Block',
    domain: 'institutional-concepts',
    aliases: ['order block', 'orderblock', 'ob zone', 'order blocks'],
    summary: 'A base of up to three small-bodied candles that price then left by at least 1.5 ATR.',
    definition:
      'On StartOva an order block is a zone: a base of up to three small-bodied candles that price left by at least 1.5 ATR. Demand when it left upward, supply when it left downward. The zone is broken by the first close beyond its far edge after it formed.',
    explainer:
      'The workstation structure engine documents this rule in services/api/src/workstation/structure-engine.ts (`zones`). Chart tools can draw the same zones. The definition is the engine\'s, not a discretionary reading of "the last opposite candle".',
    sources: [
      'services/api/src/workstation/structure-engine.ts — zones (order blocks)',
    ],
  },
  {
    conceptId: 'liquidity-sweep',
    name: 'Liquidity Sweep',
    domain: 'market-structure',
    aliases: ['liquidity sweep', 'stop hunt', 'sweep'],
    summary: 'A wick beyond a prior extreme that closes back inside.',
    definition:
      'A sweep trades beyond a prior high or low and closes back inside. Trading beyond and closing beyond is acceptance, not a sweep. The distinction is the close, which is why the detector reads closes and never intrabar highs alone.',
    explainer:
      'packages/strategy-core/src/market-structure.ts `detectSweep` is the rule: look back over prior extremes; if the last bar wicks beyond and closes back inside, that is a sweep. Holding beyond the level is acceptance.',
    sources: [
      'packages/strategy-core/src/market-structure.ts — detectSweep',
    ],
  },
];

const byAlias = (() => {
  const map = new Map<string, CuratedConcept>();
  for (const concept of CURATED_CONCEPTS) {
    map.set(concept.conceptId, concept);
    map.set(concept.name.toLowerCase(), concept);
    for (const alias of concept.aliases) map.set(alias.toLowerCase(), concept);
  }
  return map;
})();

export function curatedConceptByTerm(term: string): CuratedConcept | undefined {
  return byAlias.get(term.trim().toLowerCase());
}

export function matchCuratedConcepts(query: string): CuratedConcept[] {
  const lower = query.toLowerCase();
  const seen = new Set<string>();
  const hits: CuratedConcept[] = [];
  for (const concept of CURATED_CONCEPTS) {
    const names = [concept.name, concept.conceptId, ...concept.aliases];
    if (names.some((n) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower))) {
      if (!seen.has(concept.conceptId)) {
        seen.add(concept.conceptId);
        hits.push(concept);
      }
    }
  }
  return hits;
}
