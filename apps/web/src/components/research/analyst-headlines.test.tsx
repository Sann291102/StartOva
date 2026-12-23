import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnalystHeadlines } from './AnalystResearchPanel';

/** The Analyst tab lists headlines with their source; StartOva adds no rating, count or target. */
const html = renderToStaticMarkup(
  <AnalystHeadlines
    data={{
      symbol: 'TESTSYM',
      coverageNote: 'TEST DATA note.',
      items: [
        {
          articleId: 'a0',
          title: 'Broker changes its view on TESTSYM',
          source: 'Example Wire',
          publishedAt: '2026-12-22T09:30:00.000Z',
          url: 'https://example.com/a0',
        },
      ],
    }}
  />,
);

describe('AnalystHeadlines', () => {
  it('links the headline to its source in a new tab', () => {
    expect(html).toContain('href="https://example.com/a0"');
    expect(html).toContain('Broker changes its view on TESTSYM');
    expect(html).toContain('Example Wire');
  });

  it('shows no rating counts and no target range', () => {
    const text = html.replace(/<[^>]*>/g, ' ');
    expect(text).not.toMatch(/\b(buy|hold|sell)\b/i);
    expect(text).not.toMatch(/target/i);
  });
});
