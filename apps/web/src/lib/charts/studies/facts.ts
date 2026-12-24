import { fetchDhanExpiryList, fetchDhanOptionChain } from '../../dhanLiveFeed';
import { fetchToday, type DisciplineLimit } from '../../discipline';
import { fetchNews } from '../../news';
import { fetchTrades, parseOptionSymbol } from '../../oms';
import type { StudyFact } from './catalogue';
import { indianDay, type StudyFacts } from './kit';

/**
 * What a study asks the server for, with the routes the pages use themselves. Everything
 * is only read. A source that does not answer leaves its fact out, and the study says so.
 */
const RULES: Record<DisciplineLimit, string> = { MAX_TRADES: 'limit of trades', MAX_LOSS: 'daily loss limit', MAX_MINUTES: 'trading time' };

/** The first date of the list that is not over, whatever order the list has. */
const nextExpiry = async (symbol: string) => (await fetchDhanExpiryList(symbol)).map((d) => d.slice(0, 10)).sort().find((d) => d >= indianDay(new Date())) ?? null;

/** The chart of a contract is called "NIFTY 24300 CE"; a trade of it "NIFTY:20261231:24300:CE". */
export function isOnChart(traded: string, chart: string): boolean {
  const contract = parseOptionSymbol(traded.toUpperCase());
  return (contract ? `${contract.underlying} ${contract.strike} ${contract.optionType}` : traded.toUpperCase()) === chart.toUpperCase();
}

const LOAD: Record<StudyFact, (symbol: string) => Promise<StudyFacts>> = {
  async expiry(symbol) {
    const day = await nextExpiry(symbol);
    // Noon in India, so the date is the same day in every time zone in between.
    return { expiry: day ? new Date(`${day}T12:00:00+05:30`) : null };
  },
  async strikes(symbol) {
    const day = await nextExpiry(symbol), chain = day ? await fetchDhanOptionChain(symbol, day) : null;
    return { strikes: chain?.strikes.map((s) => ({ strike: s.strike, calls: s.ce?.oi ?? 0, puts: s.pe?.oi ?? 0 })) ?? null };
  },
  async news() {
    return { news: (await fetchNews(40)).map((n) => ({ title: n.title, at: new Date(n.publishedAt) })).filter((n) => Number.isFinite(n.at.getTime())) };
  },
  async fills(symbol) {
    const own = (await fetchTrades()).filter((t) => t.instrument && isOnChart(t.instrument.symbol, symbol));
    return { fills: own.map((t) => ({ side: t.side === 'BUY' ? 'buy' as const : 'sell' as const, at: new Date(t.executedAt), price: Number(t.fillPrice) })) };
  },
  async rule() {
    // Going past a rule asks for a reason, and that answer has the time.
    const first = (await fetchToday()).session?.overrides.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
    return { rule: first ? { name: RULES[first.limitType], at: new Date(first.createdAt) } : null };
  },
};

export async function loadFacts(wanted: readonly StudyFact[], symbol: string): Promise<StudyFacts> {
  const all = await Promise.all(wanted.map((f) => LOAD[f](symbol).catch((): StudyFacts => ({}))));
  return Object.assign({}, ...all) as StudyFacts;
}
