import { describe, expect, it } from 'vitest';
import { LEGAL_DOCUMENTS as SETTINGS_DOCUMENTS } from '@/components/settings/legal-documents';
import { LEGAL_DOCUMENTS } from './documents';

/** What the legal pages say about plans and money (owner, 23 December 2026: payments are on, no order limit). */
const text = JSON.stringify(LEGAL_DOCUMENTS);

describe('plans and payment in the legal documents', () => {
  it('never says that payments are off', () => {
    expect(text).not.toMatch(/not switched on|no account can be charged|not yet in use/i);
  });

  it('promises no limit on paper orders, because none exists', () => {
    expect(text).not.toMatch(/allowance (?:of|on) simulated|paper orders? (?:a|per) day/i);
  });

  it('tells who takes the payment, what renews, how to cancel and that refund terms are open', () => {
    const terms = JSON.stringify(LEGAL_DOCUMENTS.find((d) => d.slug === 'terms'));
    for (const part of [/Stripe/, /does not renew/, /renews? .*until you cancel/, /refund terms/i]) expect(terms).toMatch(part);
  });

  it('sells no paper-trading add-on: it comes with Intelligence, after consent', () => {
    const settings = JSON.stringify(SETTINGS_DOCUMENTS);
    expect(text + settings).not.toMatch(/add-on|Autonomous Paper Trading/i);
    expect(text).toMatch(/included with StartOva Intelligence/);
    expect(settings).toMatch(/If you have StartOva Intelligence and you give consent/);
  });
});
