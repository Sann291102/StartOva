import { describe, expect, it } from 'vitest';
import { analystHeadlines, parseCompanyNews } from './research.service';

/**
 * The Analyst answer is headlines only (owner decision 2026-12-23).
 *
 * It used to read BUY, HOLD, SELL and a price target out of headline words by
 * pattern and add them up. StartOva has no analyst-data source, and its own
 * legal page says no surface publishes a price target, so the answer now
 * carries each article as its publisher wrote it and nothing derived from it.
 */

const rss = (titles: string[]) => `<rss><channel>${titles
  .map(
    (title, i) => `<item><title>${title}</title><link>https://example.com/a${i}</link><guid>a${i}</guid>
      <pubDate>Tue, 22 Dec 2026 09:30:00 GMT</pubDate><description>${title}</description><source>Example Wire</source></item>`,
  )
  .join('')}</channel></rss>`;

const news = parseCompanyNews(
  rss([
    'Broker upgrades TESTSYM to buy, raises price target to Rs 3,200',
    'Broker downgrade: sell TESTSYM, price target Rs 9',
    'TESTSYM CEO resigns after board review',
  ]),
);

describe('analystHeadlines', () => {
  it('keeps the articles about analyst views and leaves the others out', () => {
    expect(analystHeadlines('TESTSYM', news)?.items.map((i) => i.articleId)).toEqual(['a0', 'a1']);
  });

  it('carries the article and its source, and no rating, count, broker or target', () => {
    const answer = analystHeadlines('TESTSYM', news)!;
    expect(Object.keys(answer).sort()).toEqual(['coverageNote', 'items', 'symbol']);
    for (const item of answer.items) {
      expect(Object.keys(item).sort()).toEqual(['articleId', 'publishedAt', 'source', 'title', 'url']);
    }
  });

  it('answers nothing when no article is about an analyst view', () => {
    expect(analystHeadlines('TESTSYM', news.slice(2))).toBeNull();
  });
});
