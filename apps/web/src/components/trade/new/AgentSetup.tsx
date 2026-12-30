'use client';

import { useEffect, useMemo, useState } from 'react';
import { KeyValue, Section, Skeleton, Tag, Unavailable, cn } from '@startova/ui';
import { Money } from '@/components/account/parts';
import { ChartFrame } from '@/components/charts/ChartFrame';
import { moment } from '@/lib/account/words';
import type { ChartDrawing } from '@/lib/charts/drawings';
import { fmt } from '@/lib/format';
import { useCandles } from '@/lib/hooks/useCandles';
import { usePhone } from '@/lib/hooks/usePhone';
import { AGENT_EXIT_REASON_LABELS } from '@/lib/oms';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { SETUP_SOURCE, positionName, reward, type ProofItem, type SetupStep, type SetupView } from '@/lib/trade/setup';
import { aroundSetup, type useSetup } from '@/lib/trade/useSetup';

const NONE: ChartDrawing[] = [];

/** A chart is one picture to a screen reader, so what she drew on it is also said in words. */
function Drawn() {
  const drawings = useWorkspaceStore((s) => s.chartDrawings?.drawings);
  const labels = (drawings ?? NONE).flatMap((d) => (d.source === SETUP_SOURCE && d.label ? [d.label] : []));
  return labels.length ? <ul className="sr-only" aria-label="Drawn on the chart">{labels.map((l, i) => <li key={i}>{l}</li>)}</ul> : null;
}

/** What an agent traded and why, under the chart Tara drew it on. A contract brings the chart of its stock or index with it. */
export function AgentSetup({ query }: { query: ReturnType<typeof useSetup> }) {
  const { data, isError, isPending, isFetching, refetch } = query;
  if (isPending) return <Skeleton className="mt-3 h-[140px] w-full" />;
  if (isError && !data) return <Unavailable className="py-4" reason="The setup of this trade cannot be loaded right now. Nothing is drawn in its place." onRetry={() => void refetch()} busy={isFetching} />;
  if (!data) return null;
  if (data.status === 'none') return <p className="py-3 text-[14px]" data-testid="agent-setup" data-status="none">{data.text}</p>;
  return <Story setup={data.setup} />;
}

function Story({ setup: s }: { setup: SetupView }) {
  const live = s.live, long = s.side === 'long';
  // A put is bought like a call, so a contract is always a long position in its own prices.
  const own = s.contract?.plan ?? s.plan, bought = s.contract ? true : long, ratio = reward(own && { ...own, entry: live?.entry ?? own.entry }, bought);
  const trade = [
    { label: 'Agent', value: s.agent },
    { label: 'Position', value: positionName(bought) },
    ...(ratio !== null ? [{ label: 'Risk and reward', value: `1 to ${ratio.toFixed(2)}` }] : []),
    { label: 'Decided', value: moment(s.decidedAt) },
    ...(live?.entry != null ? [{ label: 'Bought or sold at', value: fmt(live.entry) }] : []),
    ...(s.contract?.plan ? [{ label: 'Stop and target of the contract', value: `${fmt(s.contract.plan.stop!)} and ${fmt(s.contract.plan.target!)}` }] : []),
    ...(s.plan && s.plan.stop !== null && s.plan.target !== null ? [{ label: s.contract ? `Stop and target on ${s.symbol}` : 'Stop and target', value: `${fmt(s.plan.stop)} and ${fmt(s.plan.target)}` }] : []),
    ...(live?.status === 'closed' ? [{ label: 'Closed', value: `${live.exit != null ? fmt(live.exit) : 'No price kept'}${live.exitReason ? `, ${AGENT_EXIT_REASON_LABELS[live.exitReason] ?? live.exitReason}` : ''}` }] : []),
    ...(live?.realizedPnl != null ? [{ label: 'Result', value: <Money value={live.realizedPnl} digits={2} /> }] : []),
  ];
  return (
    <div className="flex flex-col gap-5 pt-4" data-testid="agent-setup" data-status="ok" data-prices={s.prices}>
      <Drawn />
      {s.contract && <Underlying setup={s} />}
      <Section
        title={`${long ? 'Long' : 'Short'} setup on ${s.symbol}`}
        meta={`${s.strategy}, ${s.timeframe === '5m' ? '5' : '15'}-minute candles`}
        actions={<Tag tone={live?.status === 'open' ? 'accent' : 'plain'}>{live?.status === 'open' ? 'Open now' : live ? 'Closed' : 'No fill'}</Tag>}
      >
        <p className="pb-3 text-[13px] text-muted">
          Tara drew what the agent saw when it decided. {s.contract ? `The contract is above with its own prices; the setup itself is on ${s.symbol}.` : ''} {s.prices ? '' : 'You see when each step happened; the agent’s own levels are not shown.'} Paper trade, no advice.
        </p>
        <div className="grid gap-x-8 gap-y-5 min-[900px]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <Steps steps={s.steps} />
          <div className="flex flex-col gap-5"><KeyValue items={trade} /><Proof items={s.proof?.items ?? []} long={long} /></div>
        </div>
      </Section>
    </div>
  );
}

const WORD = { pass: 'Done', fail: 'Not met', not_assessed: 'Not seen' } as const;

export function Steps({ steps }: { steps: readonly SetupStep[] }) {
  return (
    <ol aria-label="Steps of the setup" className="text-[13px]">
      {steps.map((p) => (
        <li key={p.key} className="flex gap-3 border-b border-border py-2" data-step={p.key} data-result={p.result}>
          <span className={cn('mt-px w-[62px] shrink-0 text-[12px]', p.result === 'pass' ? 'text-up-text' : p.result === 'fail' ? 'text-down-text' : 'text-muted')}>{WORD[p.result]}</span>
          <span className="min-w-0 flex-1"><b className="font-semibold">{p.label}</b><span className="block text-muted">{p.text}</span></span>
          {p.at !== null && <span className="shrink-0 text-[12px] tabular-nums text-muted">{moment(new Date(p.at).toISOString())}</span>}
        </li>
      ))}
    </ol>
  );
}

const GROUPS = [['institutions_day', 'Institutions, end of day'], ['institutions_today', 'Institutions, today'], ['indicators', 'Indicators, support only']] as const;

/** Three kinds of proof, kept apart. A missing one says so and counts for nothing. */
export function Proof({ items, long, bare = false }: { items: readonly ProofItem[]; long: boolean; /** The place already names the group, and there is no side to agree with. */ bare?: boolean }) {
  if (items.length === 0) return null;
  return (
    <div data-testid="setup-proof">
      {GROUPS.map(([key, title]) => {
        const own = items.filter((i) => i.group === key);
        return own.length === 0 ? null : (
          <div key={key} className="pb-3">
            {!bare && <h3 className="pb-1 text-[13px] font-semibold">{title}</h3>}
            <ul className="text-[13px]">
              {own.map((i) => (
                <li key={i.key} className="border-b border-border py-1.5">
                  <span className="flex items-baseline justify-between gap-3"><span>{i.label}</span><span className={cn('shrink-0 text-[12px]', !i.available || !i.leans ? 'text-muted' : (i.leans === 'long') === long ? 'text-up-text' : 'text-down-text')}>{!i.available ? 'Not available' : !i.leans ? 'Neutral' : bare ? (i.leans === 'long' ? 'Buying side' : 'Selling side') : (i.leans === 'long') === long ? 'With it' : 'Against it'}</span></span>
                  {i.available && <span className="block text-[12px] text-muted">{i.text}{i.asOf && ` ${/T/.test(i.asOf) ? moment(i.asOf) : i.asOf}.`}</span>}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** The stock or index behind a contract, with the whole setup. Linked to the chart above by the same moments. */
function Underlying({ setup: s }: { setup: SetupView }) {
  const phone = usePhone(), height = phone ? 300 : 420;
  const read = useCandles(s.symbol, s.timeframe, s.timeframe === '5m' ? 30 : 60);
  const bars = read.candles?.length ?? 0;
  const view = useMemo(() => (read.candles?.length ? aroundSetup(s, read.candles) : null), [s, bars]); // eslint-disable-line react-hooks/exhaustive-deps
  // She starts once the chart stands: shapes that arrive with it would simply be there.
  const [ready, setReady] = useState(false);
  const [draw, setDraw] = useState(false);
  useEffect(() => { if (!ready) return undefined; const t = window.setTimeout(() => setDraw(true), 400); return () => window.clearTimeout(t); }, [ready]);
  return (
    <section aria-label={`${s.symbol} with the setup`} data-testid="setup-underlying" data-shapes={draw ? view?.drawings.length ?? 0 : 0}>
      <h2 className="pb-2 text-[16px] font-semibold">{s.symbol}, the setup behind this contract</h2>
      {view ? (
        <ChartFrame candles={view.candles} height={height} fitKey={`setup|${s.id}`} intervalMinutes={s.timeframe === '5m' ? 5 : 15} drawings={draw ? view.drawings : NONE} symbol={s.symbol} persistenceScope="setup" persistenceKey={`setup|${s.id}`} onChartReady={(c) => setReady(c !== null)} aria-label={`${s.symbol}, candles with the setup`} />
      ) : read.status === 'loading' ? <Skeleton className="w-full"><span className="block" style={{ height }} /></Skeleton>
        : <Unavailable className="py-4" reason={`The candles of ${s.symbol} cannot be loaded right now, so its setup is not drawn.`} />}
    </section>
  );
}
