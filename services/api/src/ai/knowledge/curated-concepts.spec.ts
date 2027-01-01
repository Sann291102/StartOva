import { describe, expect, it } from 'vitest';
import { CURATED_CONCEPTS, matchCuratedConcepts } from './curated-concepts';

describe('curated concept pack', () => {
  it('cites an in-repo source for every concept the engine teaches', () => {
    expect(CURATED_CONCEPTS.length).toBeGreaterThanOrEqual(5);
    for (const concept of CURATED_CONCEPTS) {
      expect(concept.sources.length).toBeGreaterThan(0);
      expect(concept.definition.length).toBeGreaterThan(40);
    }
  });

  it('matches FVG, BOS and CHoCH from the question that used to be refused', () => {
    const hits = matchCuratedConcepts('How does the FVG concept work, and what is BOS, MSS, CHoCH?');
    expect(hits.map((h) => h.conceptId).sort()).toEqual(
      ['break-of-structure', 'change-of-character', 'fair-value-gap', 'market-structure-shift'].sort(),
    );
  });

  it('does not invent a citation for a concept the engine does not detect', () => {
    expect(matchCuratedConcepts('what is a liquidity void')).toEqual([]);
    expect(matchCuratedConcepts('explain premium and discount zones')).toEqual([]);
  });
});
