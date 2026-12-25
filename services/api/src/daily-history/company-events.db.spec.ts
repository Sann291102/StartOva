/**
 * Board meetings and news of one stock against a REAL Postgres. The answers of the exchange are TEST DATA.
 * Skips without TEST_DATABASE_URL and refuses port 5433 (the owner's database).
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NseService } from '../nse/nse.service';
import { PrismaService } from '../prisma/prisma.service';
import { CompanyEventsService } from './company-events.service';

const URL = process.env.TEST_DATABASE_URL ?? '';
if (/:5433\//.test(URL)) throw new Error('company-events.db.spec refuses to run against port 5433.');

describe.skipIf(!URL)('events of one company (real Postgres)', () => {
  let prisma: PrismaService;
  const mine = `TESTEV${randomUUID().slice(0, 6).toUpperCase()}`;
  const other = `${mine}X`;
  let answer: Array<{ symbol: string; company: string; purpose: string; date: string }> | Error = [];
  let asked = 0;
  const service = () => new CompanyEventsService(prisma, { eventCalendar: async () => { asked += 1; if (answer instanceof Error) throw answer; return { events: answer, fetchedAt: '' }; } } as unknown as NseService);
  const NOW = new Date('2026-12-26T06:00:00Z');

  beforeAll(async () => { process.env.DATABASE_URL = URL; prisma = new PrismaService(); await prisma.$connect(); }, 60_000);
  afterAll(async () => {
    if (!prisma) return;
    await prisma.companyEvent.deleteMany({ where: { symbol: { in: [mine, other] } } });
    await prisma.newsEvent.deleteMany({ where: { symbols: { hasSome: [mine, other] } } });
    await prisma.$disconnect();
  });

  it('keeps a meeting after the exchange has dropped it, once, and only for its own stock', async () => {
    const list = [{ symbol: mine, company: 'TEST DATA', purpose: 'Financial Results', date: '24-Dec-2026' }, { symbol: other, company: 'TEST DATA', purpose: 'Fund Raising', date: '24-Dec-2026' }, { symbol: mine, company: 'TEST DATA', purpose: 'No day', date: 'soon' }];
    answer = list;
    const s = service();
    expect(await s.keep()).toBe(2);
    asked = 0;
    expect(await s.keep()).toBe(0);
    expect(asked).toBe(0);
    expect(await service().keep()).toBe(0);
    answer = new Error('away');
    expect((await service().of(mine, NOW)).events).toEqual([{ id: 'meeting 2026-12-24 Financial Results', kind: 'MEETING', at: '2026-12-24', title: 'Financial Results', source: 'NSE calendar', url: null }]);
  });

  it('shows a headline once, without a link that is no web address, and none of the future or of another stock', async () => {
    answer = [];
    const row = (over: object) => ({ headline: 'TEST DATA headline', source: 'test', publishedAt: new Date('2026-12-20T05:00:00Z'), symbols: [mine], eventType: 'OTHER', classifiedBy: 'test', ...over });
    await prisma.newsEvent.createMany({ data: [row({ url: 'javascript:alert(1)' }), row({ url: 'javascript:alert(1)' }), row({ headline: 'of another', symbols: [other] }), row({ headline: 'later', publishedAt: new Date('2027-02-01T05:00:00Z') })] });
    const news = (await service().of(mine, NOW)).events.filter((e) => e.kind === 'NEWS');
    expect(news.map((n) => [n.title, n.url, n.at])).toEqual([['TEST DATA headline', null, '2026-12-20T05:00:00.000Z']]);
  });
});
