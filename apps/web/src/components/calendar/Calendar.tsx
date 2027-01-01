'use client';

import { useQuery } from '@tanstack/react-query';
import { Button, Change, DataTable, DayPicker, Section, SegmentedControl, Skeleton, UiLink, Unavailable, type DataColumn } from '@startova/ui';
import { StockName } from '@/components/markets/StockName';
import { api } from '@/lib/api';
import { fetchDhanExpiryList } from '@/lib/dhanLiveFeed';
import { useAddress } from '@/lib/hooks/useAddress';
import { usePrices } from '@/lib/hooks/usePrices';
import { exchangeDay, isDay, move, weeks } from '@/lib/markets/days';
import { useFreshness } from '@/lib/markets/useFreshness';
import { useWatchlists } from '@/lib/query/useWatchlists';

interface Event { symbol: string | null; company: string | null; purpose: string | null; date: string | null }
const VIEWS = [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }] as const;
type View = (typeof VIEWS)[number]['value'];
const istToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const words = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });
const UNDERLYINGS = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'] as const;
const expiryDay = (iso: string) => iso.slice(0, 10);

/** Board "Calendar": meetings companies announced to the exchange. */
export function Calendar() {
  const [params, set] = useAddress();
  const today = istToday();
  const asked = params.get('day');
  const day = isDay(asked) ? asked : today;
  const view: View = VIEWS.find((v) => v.value === params.get('view'))?.value ?? 'week';
  const mine = params.get('mine') === '1';
  const rows = weeks(day, view);
  const [from, to] = [rows[0]![0]!, rows[rows.length - 1]![rows[rows.length - 1]!.length - 1]!];

  const events = useQuery({
    queryKey: ['nse', 'events', from, to],
    queryFn: () => api(`/nse/events?from=${from}&to=${to}`) as Promise<{ events: Event[] | null; holidays: string[]; fetchedAt: string | null }>,
    staleTime: 5 * 60_000,
  });
  const expiries = useQuery({
    queryKey: ['calendar', 'expiries'],
    queryFn: async () => {
      const lists = await Promise.all(UNDERLYINGS.map(async (symbol) => ({ symbol, days: (await fetchDhanExpiryList(symbol)).map(expiryDay) })));
      return lists;
    },
    staleTime: 30 * 60_000,
    retry: 1,
  });
  const { quotes, stocks } = usePrices();
  const fresh = useFreshness();
  const lists = useWatchlists().data;
  const watched = new Set(lists?.lists.flatMap((l) => l.items.map((i) => i.symbol)));
  const price = new Map([...(quotes ?? []), ...(stocks ?? [])].map((q) => [q.symbol, q]));
  const all = (events.data?.events ?? []).filter((e) => !mine || (e.symbol !== null && watched.has(e.symbol)));
  const on = (d: string) => all.filter((e) => exchangeDay(e.date) === d);
  const expiring = (d: string) => (expiries.data ?? []).filter((x) => x.days.includes(d)).map((x) => x.symbol);
  // Weekend days take room only when there is something on one.
  const weekend = view !== 'day' && rows.some((w) => w.slice(5).some((d) => d === day || on(d).length > 0));
  const holiday = events.data?.holidays.includes(day);
  const chosen = on(day);
  const span = view === 'day' ? words(day, { day: 'numeric', month: 'long' }) : view === 'week' ? `${words(from, { day: 'numeric', month: 'short' })} to ${words(to, { day: 'numeric', month: 'short' })}` : words(day, { month: 'long', year: 'numeric' });

  const columns: DataColumn<Event>[] = [
    { key: 'company', label: 'Company', cell: (e) => (e.symbol && price.has(e.symbol) ? <StockName symbol={e.symbol} quote={price.get(e.symbol)} fresh={fresh} /> : <b className="font-semibold">{e.symbol ?? '–'}</b>) },
    { key: 'name', label: 'Name', align: 'left', hideOnPhone: true, cell: (e) => <span className="block max-w-[320px] truncate">{e.company ?? '–'}</span> },
    { key: 'purpose', label: 'Purpose', align: 'left', cell: (e) => <span className="whitespace-normal">{e.purpose ?? 'Board meeting'}</span> },
    { key: 'day', label: 'Today', cell: (e) => <Change value={e.symbol ? price.get(e.symbol)?.changePct : null} /> },
  ];
  return (
    <div className="px-5 pb-10 max-[760px]:px-4">
      <header className="flex flex-wrap items-center gap-x-3.5 gap-y-2 pb-3.5 pt-[18px]">
        <h1 className="text-[20px] font-bold leading-7">Calendar</h1>
        <p className="text-[13px] text-muted">Board meetings that companies announced to the exchange.</p>
        <SegmentedControl label="Show" value={view} onChange={(v) => set({ view: v === 'week' ? null : v }, true)} options={VIEWS} className="ml-auto" />
      </header>
      <div className="flex flex-wrap items-center gap-2.5 border-t border-border2 py-3">
        <Button variant="outline" onClick={() => set({ day: move(day, view, -1) }, true)}>Last {view}</Button>
        <Button variant="outline" disabled={day === today} onClick={() => set({ day: null }, true)}>Today</Button>
        <Button variant="outline" onClick={() => set({ day: move(day, view, 1) }, true)}>Next {view}</Button>
        <b className="text-[14px]">{span}</b>
        <label className="ml-2 flex min-h-[34px] items-center gap-2 text-[14px]"><input type="checkbox" checked={mine} onChange={(e) => set({ mine: e.target.checked ? '1' : null })} className="h-[18px] w-[18px] accent-[var(--fill)]" />Only my watchlists</label>
      </div>
          <div className="flex flex-col gap-2">
            {rows.map((week) => <DayPicker key={week[0]} label={`Days from ${words(week[0]!, { day: 'numeric', month: 'long' })}`} value={day} onChange={(d) => set({ day: d === today ? null : d })} days={(weekend ? week : week.slice(0, 5)).map((date) => ({ date, count: events.data?.events ? on(date).length : undefined, closed: events.data?.holidays.includes(date) ? 'Market holiday' : undefined }))} />)}
          </div>
          <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 pt-4 max-[1000px]:grid-cols-1">
            <Section title={words(day, { weekday: 'long', day: 'numeric', month: 'long' })} meta={holiday ? 'The exchange is closed' : undefined}>
              {events.isPending ? <Skeleton className="h-[180px] w-full" /> : !events.data?.events ? <Unavailable reason="The calendar of the exchange cannot be reached right now." detail="Nothing is guessed in its place." onRetry={() => void events.refetch()} busy={events.isFetching} /> : (
                <DataTable caption={`Meetings on ${words(day, { day: 'numeric', month: 'long' })}`} columns={columns} rows={chosen} rowKey={(e) => `${e.symbol}|${e.purpose}|${chosen.indexOf(e)}`} maxHeight={560}
                  empty={mine ? 'None of the companies on your watchlists has a meeting on this day.' : day < today ? 'The exchange sends only what is still ahead, so past days are empty.' : 'No company has announced a meeting for this day.'} />
              )}
              {events.data?.fetchedAt && <p className="pt-2.5 text-[12px] text-muted">From the website of NSE, read {new Date(events.data.fetchedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}.</p>}
            </Section>
            <div>
              <Section title="Option expiries">
                {expiries.isPending ? <Skeleton className="h-[80px] w-full" /> : expiries.isError ? <Unavailable reason="The option chain cannot be reached right now." detail="Nothing is guessed in its place." onRetry={() => void expiries.refetch()} busy={expiries.isFetching} />
                  : expiring(day).length === 0 ? <p className="text-[14px] text-muted">None of NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY or SENSEX expires on this day, according to the option chain.</p>
                    : <ul className="text-[14px]">{expiring(day).map((symbol) => <li key={symbol} className="border-b border-border py-1.5"><UiLink href={`/trade?symbol=${symbol}`} className="font-semibold hover:text-accent hover:underline">{symbol}</UiLink> expiry</li>)}</ul>}
                <p className="pt-2 text-[12px] text-muted">Taken from the live option-chain expiry list, not from a calendar file.</p>
              </Section>
              <Section title="Not here yet" className="mt-5">
                <div className="flex flex-col gap-2.5 text-[14px]">
                  <p><b>Economic releases</b>, such as inflation and RBI policy. No source is connected.</p>
                  <p><b>My reminders</b> need a place to store them.</p>
                </div>
              </Section>
              <Section title="Your own trades" className="mt-5"><UiLink href="/portfolio" className="text-[13px] text-accent hover:underline">See Trade history</UiLink></Section>
            </div>
          </div>
    </div>
  );
}
