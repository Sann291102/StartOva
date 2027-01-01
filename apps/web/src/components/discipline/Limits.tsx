'use client';

import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DataTable, KeyValue, PageHeader, Section, Skeleton, Unavailable } from '@startova/ui';
import { shortDay } from '@/lib/account/words';
import { fetchOverrideHistory, fetchRules, type DisciplineSessionDto } from '@/lib/discipline';
import { LIMIT_WORD, hoursText, pauseEnd, pauseText, rupees, usedText } from '@/lib/rules';
import { useDisciplineStore } from '@/lib/store/disciplineStore';
import { useSessionStore } from '@/lib/store/sessionStore';
import { ChangingRules } from './ChangingRules';
import { PauseAfterLoss } from './PauseAfterLoss';
import { RulesLine } from './RulesLine';

/** How many of the newest the page lists. */
const NEWEST = 100;

/**
 * The page `/discipline` (boards "Limits" and "Limits-Every-Day"): the person's
 * rules, what is used of them today, and the times they went past one. The rules
 * are set once and hold every trading day.
 */
export function Limits() {
  const status = useDisciplineStore((s) => s.status);
  const today = useDisciplineStore((s) => s.today);
  const refresh = useDisciplineStore((s) => s.refresh);
  const user = useSessionStore((s) => (s.status === 'authenticated' ? s.user?.id : undefined));
  // The page can be opened by itself; starting twice does nothing.
  useEffect(() => useDisciplineStore.getState().init(), []);
  const session = today?.session ?? null;
  const saved = useDisciplineStore((s) => s.saved);
  const rules = useQuery({ queryKey: ['discipline', 'rules', user], queryFn: fetchRules, enabled: !!user });
  const stored = saved ?? rules.data;
  const past = useQuery({ queryKey: ['discipline', 'overrides', user, session?.overrides.length ?? 0], queryFn: () => fetchOverrideHistory({ limit: NEWEST }), enabled: !!user });

  return (
    <div className="px-5 pb-10 text-text max-[760px]:px-4 max-[760px]:pb-24">
      <PageHeader title="Today's limits" context="You set these for yourself. StartOva keeps them and shows them back." />
      <div className="grid gap-x-8 gap-y-6 min-[1000px]:grid-cols-[minmax(0,1fr)_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Section title="Today" divider={false}>
            {status === 'error' && !today ? <Unavailable reason="Today's use cannot be loaded right now. Your limits still hold for every order." onRetry={() => void refresh()} /> : !today ? <Skeleton className="h-[120px] w-full" /> : (
              <>
                <RulesLine className="mb-2" />
                {session ? <Left session={session} /> : (
                  <p className="text-[13px]">{today.reason === 'not_a_trading_day' ? 'No trading today: the market is closed. Your rules start again on the next trading day.' : today.reason === 'before_market_open' ? 'Your rules start when the market opens at 09:15.' : 'You have no rules yet.'}</p>
                )}
              </>
            )}
          </Section>
          <Section title="Times you went past a limit">
            {past.isError && !past.data ? <Unavailable reason="The list cannot be loaded right now." onRetry={() => void past.refetch()} busy={past.isFetching} /> : !past.data ? <Skeleton className="h-[90px] w-full" /> : (
              <DataTable caption="Times you went past a limit" rows={past.data} rowKey={(o) => o.id} empty={<span className="text-[13px] text-muted">None so far.</span>} columns={[
                { key: 'day', label: 'Day', width: '110px', cell: (o) => shortDay(o.tradingDate.slice(0, 10), true) },
                { key: 'limit', label: 'Limit', align: 'left', width: '130px', cell: (o) => LIMIT_WORD[o.limitType] },
                { key: 'reason', label: 'Your reason', align: 'left', cell: (o) => <span className="block whitespace-normal break-words py-1.5">{o.reason}</span> },
              ]} />
            )}
            {past.data?.length === NEWEST && <p className="pt-2 text-[12px] text-muted">The newest {NEWEST} are listed.</p>}
          </Section>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <ChangingRules stored={stored} />
          {stored ? <PauseAfterLoss stored={stored} /> : rules.isError ? <Unavailable reason="Your pause cannot be loaded right now." onRetry={() => void rules.refetch()} busy={rules.isFetching} /> : <Skeleton className="h-[180px] w-full" />}
          <p className="text-[12px] text-muted">StartOva never sets these for you and never suggests what to trade.</p>
        </div>
      </div>
    </div>
  );
}

function Left({ session: s }: { session: DisciplineSessionDto }) {
  const b = s.budget;
  const reached = (limit: keyof typeof LIMIT_WORD, left: string) => (b.breachedLimits.includes(limit) ? <span className="text-amber">Reached</span> : left);
  return (
    <>
      <KeyValue items={[
        { label: 'Trades left today', value: reached('MAX_TRADES', `${b.remainingTrades} of ${s.maxTrades}`) },
        { label: 'Loss left today', value: reached('MAX_LOSS', `${rupees(b.remainingLoss)} of ${rupees(s.maxLoss)}`) },
        { label: 'Time left today', value: reached('MAX_MINUTES', `${usedText(b.remainingMinutes)} of ${hoursText(s.maxMinutes)}`) },
        { label: 'Pause after a loss', value: s.pausedUntil ? <span className="text-amber">Until {pauseEnd(s.pausedUntil)}</span> : pauseText(s.pauseMinutes) },
        { label: 'Profit target', value: s.targetProfit === null ? 'Not set' : `${rupees(s.targetProfit)}${b.targetReached ? ', reached' : ''}` },
      ]} />
      <p className="pt-2 text-[12px] text-muted">Past a limit a new trade asks for your reason, and your reason is kept. Closing a position never asks.{s.pauseMinutes > 0 && ' During the pause nothing new can be opened.'}</p>
    </>
  );
}
