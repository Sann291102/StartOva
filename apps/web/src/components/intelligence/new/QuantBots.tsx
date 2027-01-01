'use client';

import { useState, type ReactNode } from 'react';
import { Button, ConfirmAction, Section, Skeleton, Tag, Unavailable, cn } from '@startova/ui';
import { BOT_TESTS, BOT_WORDS, SUM_FACTS } from '@/lib/intelligence/quantBotWords';
import { legName, useQuantBotAction, useQuantBots, type Bot, type BotCheck, type BotKind, type Sums } from '@/lib/intelligence/quantBots';

const rupees = (n: number) => `${Math.round(n) < 0 ? '−' : ''}₹${Math.abs(Math.round(n)).toLocaleString('en-IN')}`;
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const ACT = { trade: 'Traded', wait: 'Waited', hold: 'Held' } as const;
const GROUPS: Array<[string, BotKind[]]> = [['On weekly NIFTY options', ['range', 'spread', 'straddle']], ['On NIFTY itself, with the fund NIFTYBEES', ['trend', 'dip', 'steady']]];

/** Six fixed rules with a switch each, the sums they decide with, and what each one did. Paper only. */
export function QuantBots() {
  const q = useQuantBots(true);
  const [kind, setKind] = useState<BotKind>('range');
  if (q.isPending) return <Skeleton className="mt-4 h-[520px] w-full" />;
  if (!q.data) return <Unavailable className="py-6" reason="The bots cannot be loaded right now." onRetry={() => void q.refetch()} busy={q.isFetching} />;
  const d = q.data, bot = d.bots.find((b) => b.kind === kind)!;
  return (
    <div className="flex-1 pb-8 pt-4" data-testid="quant-bots">
      <p className="max-w-[86ch] pb-4 text-[14px]">Each bot is a fixed rule. It decides once a day, shows the numbers it stood on, and buys and sells on paper by itself. <b className="font-semibold">None of the six has shown that it earns money.</b> They are here to be watched and learned from.</p>
      <div className="grid grid-cols-[minmax(300px,5fr)_7fr] gap-x-8 gap-y-6 max-[1000px]:grid-cols-1">
        <div className="flex flex-col gap-5">
          {GROUPS.map(([title, kinds]) => (
            <Section key={title} title={title}>
              <ul>{kinds.map((k) => <Row key={k} bot={d.bots.find((b) => b.kind === k)!} chosen={k === kind} onChoose={() => setKind(k)} />)}</ul>
            </Section>
          ))}
          <p className="text-[12px] text-muted">A bot may use at most {d.limits.potPct}% of your paper money, now {rupees(d.limits.pot)}. All together: {d.limits.openTrades} open trades, and nothing new after a loss of {rupees(d.limits.lossPerDay)} in a day. Your own trading limits count too.</p>
        </div>
        <Detail key={kind} bot={bot} />
      </div>
      <Sheet sums={d.sums} />
    </div>
  );
}

function Row({ bot, chosen, onChoose }: { bot: Bot; chosen: boolean; onChoose: () => void }) {
  const act = useQuantBotAction(), w = BOT_WORDS[bot.kind], open = bot.trades.find((t) => t.state !== 'closed'), on = act.isPending && act.variables && 'on' in act.variables ? act.variables.on : bot.on;
  return (
    <li className={cn('flex items-center gap-3 border-b border-border px-2 py-1.5', chosen && 'bg-hover')} data-testid="quant-bot" data-kind={bot.kind} data-on={bot.on}>
      <button type="button" onClick={onChoose} aria-current={chosen || undefined} className="min-h-[48px] min-w-0 flex-1 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <b className="block text-[14px] font-semibold">{w.name}{open && <Tag tone="accent" className="ml-2">Trade open</Tag>}</b>
        <span className="text-[12.5px] text-muted">{w.line}</span>
        {act.error && <span role="alert" className="block text-[12.5px] text-down-text">{(act.error as Error).message}</span>}
      </button>
      <label className="flex min-h-[44px] items-center gap-2 text-[12.5px]"><span aria-hidden="true">{on ? 'On' : 'Off'}</span><input type="checkbox" role="switch" aria-label={`${w.name} on or off`} checked={on} disabled={act.isPending} onChange={(e) => act.mutate({ kind: bot.kind, on: e.target.checked })} className="h-5 w-5 accent-[var(--fill)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" /></label>
    </li>
  );
}

function Detail({ bot }: { bot: Bot }) {
  const w = BOT_WORDS[bot.kind], t = BOT_TESTS[bot.kind], open = bot.trades.find((x) => x.state !== 'closed'), done = bot.trades.filter((x) => x.state === 'closed'), last = bot.decisions[0];
  return (
    <div className="flex min-w-0 flex-col gap-5" data-testid="quant-bot-detail" data-kind={bot.kind}>
      <Section title={`How ${w.name} decides`}>
        <ol className="list-decimal space-y-1.5 pl-5 text-[13.5px]">{w.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      </Section>
      {open && <Open bot={bot} trade={open} />}
      <Section title="Last decision" meta={last && `${dayOf(last.at)}, ${timeOf(last.at)} IST`} data-testid="quant-bot-decision">
        {last ? <><p className="pb-2 text-[13.5px]"><b className="font-semibold">{ACT[last.act]}.</b> {last.why}</p><Checks rows={last.checks} /></>
          : <p className="text-[13.5px] text-muted">{bot.on ? `None yet. ${w.when}` : `Switch it on, and its first decision appears here. ${w.when}`}</p>}
        {bot.decisions.length > 1 && <ul className="pt-2 text-[12.5px]">{bot.decisions.slice(1).map((x) => <li key={x.day} className="flex gap-3 border-b border-border py-1.5"><span className="w-[52px] shrink-0 text-muted">{dayOf(x.at)}</span><span><b className="font-semibold">{ACT[x.act]}.</b> {x.why}</span></li>)}</ul>}
      </Section>
      <Section title="Its test on real prices" meta={t.span} data-testid="quant-bot-test">
        <p className="pb-2 text-[13.5px]"><Tag tone="amber" className="mr-2">Not passed</Tag>{t.verdict}</p>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-x-5 gap-y-2.5">{t.facts.map(([k, v]) => <div key={k}><dt className="text-[12px] text-muted">{k}</dt><dd className="text-[15px] font-semibold tabular-nums">{v}</dd></div>)}</dl>
      </Section>
      {done.length > 0 && (
        <Section title="Finished paper trades">
          <ul className="text-[13px]">{done.map((x) => <li key={x.id} className="flex gap-3 border-b border-border py-1.5"><span className="w-[110px] shrink-0 text-muted">{dayOf(x.openedAt)}{x.closedAt && ` to ${dayOf(x.closedAt)}`}</span><span className="min-w-0 flex-1">{x.note ?? x.legs.map((l) => legName(l.symbol)).join(', ')}</span><span className="tabular-nums">{x.result === null ? 'not known' : rupees(x.result)}</span></li>)}</ul>
        </Section>
      )}
    </div>
  );
}

function Open({ bot, trade }: { bot: Bot; trade: Bot['trades'][number] }) {
  const act = useQuantBotAction(), [ask, setAsk] = useState(false);
  return (
    <Section title="Open paper trade" meta={`since ${dayOf(trade.openedAt)}`} actions={<Button size="sm" variant="outline" onClick={() => setAsk(true)}>Close now</Button>} data-testid="quant-bot-trade">
      <ul className="text-[13.5px]">{trade.legs.map((l) => <li key={l.symbol} className="flex justify-between border-b border-border py-1.5"><span>{l.quantity > 0 ? 'Bought' : 'Sold'} {legName(l.symbol)}</span><span className="tabular-nums">{Math.abs(l.quantity)}</span></li>)}</ul>
      <p className="pt-2 text-[13.5px]">Now {trade.result === null ? <span className="text-muted">not known, a price is missing</span> : <b className="font-semibold tabular-nums">{rupees(trade.result)}</b>}{trade.maxLoss !== null && <>, largest loss {rupees(trade.maxLoss)} before costs</>}.</p>
      <ConfirmAction open={ask} title={`Close the trade of ${BOT_WORDS[bot.kind].name}?`} effect="It is closed on paper at the prices of now, and the bot is switched off." action="Close the trade" stay="Keep it" busy={act.isPending} error={act.error ? (act.error as Error).message : undefined} onConfirm={() => act.mutate({ kind: bot.kind, close: true }, { onSuccess: () => setAsk(false) })} onClose={() => { setAsk(false); act.reset(); }} />
    </Section>
  );
}

const Checks = ({ rows }: { rows: BotCheck[] }) => (rows.length === 0 ? null : (
  <ul className="text-[13px]">{rows.map((c) => (
    <li key={c.label} className="flex items-baseline gap-3 border-b border-border py-1.5"><span className="min-w-0 flex-1">{c.label}</span><b className="font-semibold tabular-nums">{c.value}</b><span className="w-[64px] text-right text-[12px] text-muted">{c.held === undefined ? '' : c.held ? 'holds' : 'does not'}</span></li>
  ))}</ul>
));

/** The sums on the chain as it is now, each beside what five years of NIFTY said about it. */
function Sheet({ sums }: { sums: Sums | null }) {
  return (
    <Section title="The sums they decide with" meta={sums ? `NIFTY ${sums.spot.toLocaleString('en-IN')}, options of ${dayOf(`${sums.expiry}T12:00:00+05:30`)}, ${sums.daysLeft} trading days left, ${timeOf(sums.at)} IST` : undefined} className="mt-7" data-testid="quant-sums" data-state={sums ? 'live' : 'none'}>
      {!sums && <p className="pb-2 text-[13.5px] text-muted">There are no option prices right now, so the middle column is empty.</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-[13px]">
        <thead><tr className="border-b border-border2 text-[12px] text-muted"><Th>What is checked</Th><Th>The sum</Th><Th>Now</Th><Th>Does it hold on NIFTY?</Th></tr></thead>
        <tbody>{SUM_FACTS.map((f) => { const line = sums?.lines.find((l) => l.key === f.key); return <tr key={f.key} className="border-b border-border align-top" data-key={f.key}><td className="py-2 pr-4 font-semibold">{f.what}</td><td className="py-2 pr-4 text-muted">{f.sum}</td><td className="whitespace-nowrap py-2 pr-4 tabular-nums">{line?.value ?? '–'}</td><td className="py-2">{f.fact}</td></tr>; })}</tbody>
      </table></div>
    </Section>
  );
}
const Th = ({ children }: { children: ReactNode }) => <th scope="col" className="py-1.5 pr-4 font-normal">{children}</th>;
