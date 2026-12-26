import { istDateKey } from '@startova/market-data';
import { Injectable } from '@nestjs/common';
import { MAX_EVENTS, NseService, eventDay } from '../nse/nse.service';
import { PrismaService } from '../prisma/prisma.service';

/** The list of the exchange changes through the day; four reads are enough. */
const EVERY_MS = 6 * 60 * 60_000;
const DAY = 86_400_000;
/** As far back as the daily chart goes. */
const BACK_DAYS = 370;
const MOST = 60;

export interface ChartEvent {
  id: string;
  kind: 'MEETING' | 'NEWS';
  /** The day of a meeting (YYYY-MM-DD, India), the moment of news (ISO). */
  at: string;
  title: string;
  source: string;
  url: string | null;
}

/**
 * What happened to one company on which day, for the time line of its chart.
 *
 * Board meetings come from the calendar of the exchange. It lists the coming ones only, so they are kept here
 * and a chart shows them after their day too. News are the stored headlines that name this stock; a headline
 * that names none is not guessed onto a chart. There is no source for dividends, so none are shown.
 */
@Injectable()
export class CompanyEventsService {
  private keptAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly nse: NseService,
  ) {}

  /** Called by the daily history job, on the leader alone. */
  async keep(now = Date.now()): Promise<number> {
    if (now - this.keptAt < EVERY_MS) return 0;
    this.keptAt = now;
    const { events } = await this.nse.eventCalendar(MAX_EVENTS);
    const data = events.flatMap((e) => {
      const day = eventDay(e.date);
      return e.symbol && day ? [{ symbol: e.symbol.trim().toUpperCase().slice(0, 40), day, purpose: (e.purpose ?? 'Board meeting').trim().slice(0, 200), company: e.company?.slice(0, 200) ?? null }] : [];
    });
    return data.length === 0 ? 0 : (await this.prisma.companyEvent.createMany({ data, skipDuplicates: true })).count;
  }

  async of(symbol: string, now = new Date()): Promise<{ events: ChartEvent[] }> {
    const since = new Date(now.getTime() - BACK_DAYS * DAY);
    const [meetings, coming, news] = await Promise.all([
      this.prisma.companyEvent.findMany({ where: { symbol, day: { gte: istDateKey(since) } }, orderBy: { day: 'desc' }, take: MOST }),
      // Those of today's list that the job has not kept yet. Without the exchange the kept ones stay.
      this.nse.eventCalendar(MAX_EVENTS).then((r) => r.events.filter((e) => e.symbol?.trim().toUpperCase() === symbol)).catch(() => []),
      this.prisma.newsEvent.findMany({ where: { symbols: { has: symbol }, publishedAt: { gte: since, lte: now } }, orderBy: { publishedAt: 'desc' }, take: MOST, select: { id: true, headline: true, source: true, url: true, publishedAt: true } }),
    ]);
    const days = new Map(meetings.map((m) => [`${m.day}|${m.purpose}`, { day: m.day, purpose: m.purpose }]));
    for (const e of coming) {
      const day = eventDay(e.date), purpose = (e.purpose ?? 'Board meeting').trim().slice(0, 200);
      if (day) days.set(`${day}|${purpose}`, { day, purpose });
    }
    const headlines = new Map(news.map((n) => [n.headline, n]));
    return {
      events: [
        ...[...days.values()].map((m): ChartEvent => ({ id: `meeting ${m.day} ${m.purpose}`, kind: 'MEETING', at: m.day, title: m.purpose, source: 'NSE calendar', url: null })),
        // The same headline can be stored more than once.
        ...[...headlines.values()].map((n): ChartEvent => ({ id: `news ${n.id}`, kind: 'NEWS', at: n.publishedAt.toISOString(), title: n.headline.slice(0, 300), source: n.source, url: n.url && /^https:\/\//i.test(n.url) ? n.url : null })),
      ],
    };
  }
}
