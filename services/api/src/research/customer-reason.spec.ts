import { afterEach, describe, expect, it, vi } from 'vitest';
import { customerReason } from './customer-reason';
import { ResearchAnalysisService } from './research-analysis.service';
import { ResearchService } from './research.service';

/** A configuration name, such as an environment variable. No customer sentence needs one. */
const CONFIG_NAME = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/;

const cache = {
  readProfile: async () => null,
  writeProfile: async () => undefined,
  readStatement: async () => null,
  writeStatement: async () => undefined,
};

function service(): ResearchService {
  return new ResearchService({} as never, {} as never, cache as never);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('customerReason', () => {
  it('replaces a reason that names configuration', () => {
    const shown = customerReason('TWELVEDATA_API_KEY is not configured');
    expect(shown).toBe('this data source is not set up on StartOva yet');
  });

  it('replaces an instruction meant for the operator', () => {
    const shown = customerReason('the running market-data bridge has no /companyinfo route — it needs restarting on the current build');
    expect(shown).toBe('this data source is not answering right now');
  });

  it('replaces a fault inside StartOva that the reader cannot act on', () => {
    for (const detail of [
      'the market-data bridge is unreachable (connect ECONNREFUSED 127.0.0.1:4600)',
      'the market-data bridge returned HTTP 502 for the company overview',
      'the Dhan company-info feed is faulting (DH-906)',
      'the Dhan company-info feed answered with no retrieval time',
    ]) {
      expect(customerReason(detail)).toBe('this data source is not answering right now');
    }
  });

  it('keeps a reason written for the reader, word for word', () => {
    for (const reason of [
      'Dhan published no shareholding pattern for BAJAJ-AUTO',
      'NIFTYBEES is an exchange-traded fund, not a company',
      'Twelve Data returned 403',
      "FOO_BAR is not an NSE listing in Dhan's instrument master",
    ]) {
      expect(customerReason(reason)).toBe(reason);
    }
  });
});

describe('the research answer names no configuration', () => {
  it('when the data key is missing', async () => {
    vi.stubEnv('RESEARCH_FUNDAMENTALS_PROVIDER', 'twelvedata');
    vi.stubEnv('TWELVEDATA_API_KEY', '');
    const snapshot = JSON.stringify(await service().snapshot('RELIANCE', 'annual'));
    expect(snapshot).toContain('not set up on StartOva yet');
    expect(snapshot).not.toMatch(CONFIG_NAME);
    expect(JSON.stringify(await service().search('reliance'))).not.toMatch(CONFIG_NAME);
  });

  it('when the provider name is wrong', async () => {
    vi.stubEnv('RESEARCH_FUNDAMENTALS_PROVIDER', 'nosuch');
    expect(JSON.stringify(await service().snapshot('RELIANCE', 'annual'))).not.toMatch(CONFIG_NAME);
  });

  it('when AI analysis has no model to ask', async () => {
    const none = { available: false, reason: 'not published' };
    const overview = {
      available: true,
      data: { profile: { sector: 'Energy', provenance: { sourceTimestamp: null } }, statistics: { provenance: { sourceTimestamp: null } } },
    };
    const snapshot = { symbol: 'RELIANCE', overview, income: none, balance: none, cashFlow: none, ratios: none, history: none, ownership: none, segments: none };
    const research = { snapshot: async () => snapshot };
    const analysis = new ResearchAnalysisService(research as never);
    vi.spyOn(analysis as never, 'llm').mockReturnValue(null as never);
    const answer = JSON.stringify(await analysis.analyse('RELIANCE', 'annual'));
    expect(answer).toContain('AI analysis is not available');
    expect(answer).not.toMatch(CONFIG_NAME);
  });
});

describe('company news that did not arrive', () => {
  it('says the feed is not answering, without the code or the raw error', async () => {
    for (const reply of [
      async () => new Response('', { status: 429 }),
      async () => {
        throw new Error('getaddrinfo ENOTFOUND news.google.com');
      },
    ]) {
      vi.stubGlobal('fetch', reply);
      const news = await service().companyNewsSection('RELIANCE');
      expect(news).toMatchObject({ available: false, reason: 'the news feed is not answering right now' });
    }
  });
});
