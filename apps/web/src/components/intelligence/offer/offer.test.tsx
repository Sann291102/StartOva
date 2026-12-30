import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { INTELLIGENCE_PASSES } from '@startova/types';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { qk } from '@/lib/query/keys';
import { Offer } from './Offer';

/** The page for one state of the server. `null`: the price list has not answered yet. */
function page({ footprint = true, billing = null as boolean | null, agent = false }) {
  const client = new QueryClient();
  if (billing !== null) client.setQueryData(qk.billing.catalog(), { billingEnabled: billing, agentPaperTradingOpen: agent, items: [] });
  return renderToStaticMarkup(<QueryClientProvider client={client}><Offer footprint={footprint} /></QueryClientProvider>);
}
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

describe('the page before buying', () => {
  it('promises the footprint only where the server has it', () => {
    const withIt = words(page({ footprint: true }));
    expect(withIt).toContain('Five live screens');
    expect(withIt).toContain('The other four screens');
    const without = page({ footprint: false });
    expect(words(without)).toContain('Four live screens');
    expect(words(without)).toContain('All four screens');
    expect(words(without)).not.toMatch(/footprint|who was buying/i);
    expect(without).not.toContain('href="#footprint"');
  });

  it('every tile at the top leads to a part of the page', () => {
    const html = page({});
    for (const [, id] of Array.from(html.matchAll(/href="#([a-z-]+)"/g))) expect(html, id).toContain(`id="${id}"`);
  });

  it('sells only what the server sells', () => {
    const open = page({ billing: true });
    for (const p of INTELLIGENCE_PASSES) expect(open).toContain(`href="/checkout?item=${p.id}"`);
    for (const billing of [false, null]) expect(page({ billing })).not.toContain('/checkout');
    expect(words(page({ billing: false }))).toContain('No account can be charged');
  });

  it('promises agent paper trading only where it is switched on, and never as an add-on', () => {
    const open = words(page({ billing: true, agent: true }));
    expect(open).toContain('Agent paper trading in your own paper account, once you agree and set your limits');
    for (const closed of [page({ billing: true, agent: false }), page({ billing: null })]) expect(words(closed)).not.toMatch(/agent paper trading|autopilot/i);
    for (const html of [open, words(page({}))]) expect(html).not.toMatch(/add-on/i);
  });

  it('says that its market is a sample, on every picture', () => {
    expect(words(page({})).match(/Sample data/g)!.length).toBeGreaterThanOrEqual(6);
  });

  it('gives no advice and promises no result', () => {
    const text = words(page({}));
    expect(text).toContain('It never says what to buy or sell');
    expect(text).not.toMatch(/\b(guarantee|win rate|accuracy|profitable|buy now|sell now|best trades?)\b/i);
  });
});
