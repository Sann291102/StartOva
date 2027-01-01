import { INTELLIGENCE_PLANS } from '@startova/types';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlanCards, type PlanCardsProps } from './PlanCards';

const plans = INTELLIGENCE_PLANS.map((p) => ({ ...p, state: p.key === 'premium' ? ('coming' as const) : ('on_sale' as const) }));
const page = (o: Partial<PlanCardsProps> = {}) => renderToStaticMarkup(<PlanCards plans={plans} billing owned={null} footprint agentTrades {...o} />);
const card = (html: string, key: string) => html.split('data-testid="plan-').find((x) => x.startsWith(`${key}"`))!;
const words = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

describe('Basic, Gold and Premium', () => {
  it('shows the 28 days total beside every day price', () => {
    const t = words(page());
    for (const [day, total] of [['₹25', '₹700'], ['₹49', '₹1,372'], ['₹99', '₹2,772']]) expect(t).toContain(`${day} a day ${total} + GST for 28 days, paid once`);
  });

  it('sells what is on sale; Premium is coming and has no way to pay', () => {
    const html = page();
    expect(card(html, 'basic')).toContain('href="/checkout?item=intelligence_basic_28d"');
    expect(card(html, 'gold')).toContain('href="/checkout?item=intelligence_gold_28d"');
    expect(card(html, 'premium')).toMatch(/<button[^>]*disabled[^>]*>Coming</);
    expect(card(html, 'premium')).not.toContain('/checkout');
    expect(page({ billing: false })).not.toContain('/checkout');
  });

  it('tells an owner what happens to the days they have', () => {
    const basic = page({ owned: 'basic' });
    expect(words(card(basic, 'gold'))).toContain('Your Basic days wait and continue after Gold. Move up');
    expect(words(card(basic, 'basic'))).toContain('Add 28 days');
    expect(words(card(page({ owned: 'gold' }), 'basic'))).toContain('These days start when the ones you have end. Choose Basic');
    expect(words(page())).not.toMatch(/Yours|wait/);
  });

  it('sells nothing to somebody who already has it all without a pass', () => {
    const html = page({ owned: 'included' });
    for (const key of ['basic', 'gold']) expect(words(card(html, key))).toContain('Included in the plan you have');
    expect(html).not.toContain('/checkout');
    expect(words(html)).not.toMatch(/Move up|Yours|wait|added after/);
  });

  it('promises only what this server has, and gives no advice', () => {
    expect(words(page({ footprint: false }))).not.toMatch(/footprint/i);
    expect(words(page({ agentTrades: false }))).not.toMatch(/paper trading/i);
    expect(words(card(page(), 'basic'))).not.toMatch(/agent/i);
    expect(words(page())).not.toMatch(/\b(buy|sell|signal|profit|guarantee)/i);
  });
});
