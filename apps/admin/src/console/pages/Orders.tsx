'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, DataTable, Dialog, Field, KeyValue, Section, SegmentedControl, Tabs, TextInput } from '@startova/ui';
import { admin, type AgentActivity, type ExecutionAccountRow, type ExecutionProfileRow, type LivePositionRow, type OrderRow, type TradeStage } from '@/lib/api';
import { useMe } from '../Frame';
import { Figures, Page, State, To, Wait, useAddress, useAsk, useRead, useWindow, type Tone } from '../parts';
import { NONE, ago, count, long, plain, rupees, share, when } from '../words';
import { Trace, type TraceOf } from './Trace';

const price = (v: number | string | null | undefined) => (v == null ? NONE : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const pnl = (v: number | null | undefined) => <span className={v == null || v === 0 ? undefined : v > 0 ? 'text-up-text' : 'text-down-text'}>{rupees(v)}</span>;
const OrderTabs = ({ current }: { current: string }) => <Tabs label="Orders" current={current} items={[{ href: '/orders', label: 'All paper orders' }, { href: '/agent-trades', label: 'Agent trades' }]} />;

const WORKING = ['PENDING', 'OPEN', 'PARTIALLY_FILLED', 'TRIGGER_PENDING'];
const orderTone = (s: string): Tone => (s === 'FILLED' ? 'good' : s === 'REJECTED' ? 'bad' : WORKING.includes(s) ? 'wait' : 'none');
const byAgent = (o: OrderRow) => Boolean(o.executionIntentId ?? o.exitOfIntentId ?? o.placedByAgent ?? o.autonomousTradeId);
const STATES = [{ value: 'all', label: 'All' }, { value: 'FILLED', label: 'Filled' }, { value: 'working', label: 'Working' }, { value: 'REJECTED', label: 'Rejected' }];
const PLACERS = [{ value: 'anyone', label: 'Anyone' }, { value: 'people', label: 'People' }, { value: 'agents', label: 'Agents' }];
/** An order that waits this long for a server that should have taken it is stuck. */
const STUCK_MS = 5 * 60_000;

function Positions({ id }: { id?: string }) {
  const read = useRead(admin.execution.positions, 'positions', 3_000);
  return <Wait read={read} what="The positions of the agents">{(rows) => <><p data-testid="agent-open-count" className="pb-2 text-[12px] text-muted">{rows.filter((p) => p.state !== 'PENDING').length} open{rows.some((p) => p.state === 'PENDING') && `, ${rows.filter((p) => p.state === 'PENDING').length} on the way`}. Read every 3 seconds.</p><DataTable<LivePositionRow> caption={id ?? 'Live agent positions'} rows={rows} rowKey={(p) => p.positionId} empty={<span className="text-[13px] text-muted">No agent holds an open position right now.</span>} columns={[
    { key: 'agent', label: 'Agent', cell: (p) => <span data-testid="agent-position" data-symbol={p.symbol} data-agent={p.agent}><b className="font-semibold">{p.agentName}</b><span className="block text-[12px] text-muted">{p.status}{p.account && `, ${p.account}`}</span></span> },
    { key: 'what', label: 'Position', align: 'left', cell: (p) => <>{p.contractSymbol}<span className="block text-[12px] text-muted">{p.state === 'PENDING' ? 'Order placed, not filled' : `${p.side === 'long' ? 'Bought' : 'Sold'} ${when(p.entryAt)}`}</span></> },
    { key: 'qty', label: 'Quantity', cell: (p) => count(Math.abs(p.quantity)) }, { key: 'entry', label: 'Entry', cell: (p) => price(p.entryPrice) },
    { key: 'last', label: 'Now', cell: (p) => <span data-testid="agent-position-price" title={p.lastPriceAt ? `Read ${ago(p.lastPriceAt)}` : 'No live price right now'}>{price(p.lastPrice)}</span> },
    { key: 'stop', label: 'Stop', hideOnPhone: true, cell: (p) => price(p.effectiveStop) }, { key: 'target', label: 'Target', hideOnPhone: true, cell: (p) => price(p.targetPrice) }, { key: 'pnl', label: 'Result', cell: (p) => pnl(p.unrealizedPnl) },
    { key: 'why', label: 'Why', align: 'left', hideOnPhone: true, cell: (p) => <span className="block w-[300px] whitespace-normal text-[12px]">{p.reason ?? p.strategyName ?? 'No reason was recorded.'}<span className="block text-muted">Found by {p.identifiedBy.name}, looked after by {p.managedBy.name}{p.lastEvaluatedAt && `, ${ago(p.lastEvaluatedAt)}`}</span></span> },
  ]} /></>}</Wait>;
}

/** Every paper order, by people and agents (board "Admin-Orders"). */
export function Orders() {
  const me = useMe();
  const span = useWindow();
  const [state, setState] = useAddress('state', 'all');
  const [placer, setPlacer] = useAddress('by', 'anyone');
  const [q, setQ] = useState('');
  const [trace, setTrace] = useState<TraceOf | null>(null);
  const orders = useRead(() => admin.orders({ hours: span.value, limit: 500 }), `orders${span.value}`, 10_000);
  const stats = useRead(() => admin.orderStats(span.value), `stats${span.value}`, 15_000);
  const exec = useRead(() => admin.execution.stats(span.value), `exec${span.value}`, 30_000);
  const refused = useRead(() => admin.execution.rejections(span.value), `refused${span.value}`, 30_000);
  const journal = useRead(() => admin.execution.journal({ limit: 30 }), 'journal', 30_000);
  const calibration = useRead(admin.execution.calibration, 'calibration', 60_000);
  const status = useRead(admin.execution.status, 'status', 15_000);

  const by = (...s: string[]) => stats.data && stats.data.byStatus.filter((x) => s.includes(x.status)).reduce((n, x) => n + x.count, 0);
  const all = stats.data?.byStatus.reduce((n, x) => n + x.count, 0);
  const stuck = orders.data?.filter((o) => o.status === 'PENDING' && Date.now() - new Date(o.placedAt).getTime() > STUCK_MS).length;
  const words = q.trim().toLowerCase();
  const rows = (orders.data ?? []).filter((o) => (state === 'all' || (state === 'working' ? WORKING.includes(o.status) : o.status === state)) && (placer === 'anyone' || byAgent(o) === (placer === 'agents')) && (words === '' || [o.id, o.instrument?.symbol, o.instrument?.displayName, o.user?.email].some((t) => t?.toLowerCase().includes(words))));
  const decisions = exec.data?.byStatus.reduce((n, s) => n + s.count, 0);
  return (
    <Page id="orders" title="Orders" context="Every paper order, by people and agents" actions={span.picker}>
      <OrderTabs current="/orders" />
      <Figures label="Orders" items={[{ label: 'Placed', value: all == null ? null : count(all) }, { label: 'Filled', value: stats.data ? count(by('FILLED')) : null }, { label: 'Cancelled', value: stats.data ? count(by('CANCELLED', 'EXPIRED')) : null }, { label: 'Working', value: stats.data ? count(by(...WORKING)) : null, note: 'Open or partly filled' }, { label: 'Rejected', value: stats.data ? count(by('REJECTED')) : null }, { label: 'Stuck', value: stuck === undefined ? null : count(stuck), tone: stuck ? 'bad' : undefined, note: stuck ? `Waiting over ${long(STUCK_MS)}` : 'Nothing waiting too long' }]} />
      <div className="flex flex-col gap-6 pt-4">
        <Section title="Order trace" meta="Open a row to follow it." divider={false}>
          <div className="flex flex-wrap items-center gap-2 pb-3"><TextInput aria-label="Order ID or symbol" placeholder="Order ID or symbol" maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} className="max-w-[260px]" /><SegmentedControl label="State" options={STATES} value={state} onChange={setState} /><SegmentedControl label="Placed by" options={PLACERS} value={placer} onChange={setPlacer} /></div>
          <Wait read={orders} what="The orders" height="h-[280px]">{(d) => <><DataTable caption="Orders" maxHeight={460} rows={rows} rowKey={(o) => o.id} empty={<span className="text-[13px] text-muted">No order here.</span>} columns={[
            { key: 'time', label: 'Time', cell: (o) => when(o.placedAt) },
            { key: 'id', label: 'Order', align: 'left', hideOnPhone: true, cell: (o) => <span title={o.id} className="font-mono text-[12px]">{o.id.slice(0, 8)}</span> },
            { key: 'contract', label: 'Contract', align: 'left', cell: (o) => <b className="font-semibold">{o.instrument?.symbol ?? 'Unknown'}</b> }, { key: 'side', label: 'Side', align: 'left', cell: (o) => plain(o.side) }, { key: 'qty', label: 'Quantity', cell: (o) => (o.filledQuantity > 0 && o.filledQuantity < o.quantity ? `${count(o.filledQuantity)} of ${count(o.quantity)}` : count(o.quantity)) },
            { key: 'price', label: 'Filled at', hideOnPhone: true, cell: (o) => price(o.avgFillPrice) },
            { key: 'status', label: 'Status', align: 'left', cell: (o) => <span title={o.rejectReason ?? undefined}><State tone={orderTone(o.status)}>{plain(o.status)}</State></span> },
            { key: 'by', label: 'Placed by', align: 'left', cell: (o) => (byAgent(o) ? (o.agentName ?? o.executionIntent?.agent ?? o.exitOfIntent?.agent ?? 'Agent') : 'Person') },
            { key: 'trace', label: <span className="sr-only">Trace</span>, cell: (o) => <Button size="sm" variant="outline" aria-label={`Follow order ${o.id.slice(0, 8)}`} onClick={() => setTrace({ order: o.id, name: `${o.instrument?.symbol ?? 'Order'}, ${plain(o.side).toLowerCase()} ${o.quantity}` })}>Follow</Button> },
          ]} />{d.length === 500 && <p className="pt-2 text-[12px] text-muted">The newest 500 of this window are listed.</p>}</>}</Wait>
        </Section>
        <Section title="Live agent positions" actions={<To href="/agent-trades">Who decided what</To>}><Positions /></Section>
        <div className="grid items-start gap-x-8 gap-y-6 min-[1000px]:grid-cols-2">
          <Section title="Why decisions did not become orders"><Wait read={refused} what="The refusals">{(d) => <DataTable caption="Refusals" rows={d.buckets} rowKey={(b) => b.checkId ?? 'none'} empty={<span className="text-[13px] text-muted">No decision was refused.</span>} columns={[{ key: 'why', label: 'Reason', cell: (b) => <span title={b.lastReason ?? undefined}>{b.label}</span> }, { key: 'count', label: 'Count', cell: (b) => count(b.count) }]} />}</Wait></Section>
          <Section title="Agent paper trading" meta="The analysis agent"><Wait read={exec} what="The figures">{(d) => <KeyValue columnWidth={200} items={[{ label: 'Loop', value: status.data ? (status.data.enabled ? 'On' : 'Off') : 'Not measured' }, { label: 'Profiles armed', value: count(d.enabledProfiles) }, { label: 'Decisions', value: count(decisions) }, { label: 'Closed', value: count(d.closed) }, { label: 'Won', value: d.winRate == null ? 'None yet' : `${d.wins} of ${d.closed}` }, { label: 'Result', value: pnl(d.realizedPnl) }]} />}</Wait></Section>
        </div>
        <Section title="Trade journal" meta="Written when an agent's position closes"><Wait read={journal} what="The journal">{(rows2) => <DataTable caption="Trade journal" maxHeight={360} rows={rows2} rowKey={(j) => j.id} empty={<span className="text-[13px] text-muted">No agent position has closed yet.</span>} columns={[
          { key: 'closed', label: 'Closed', cell: (j) => when(j.exitAt) }, { key: 'what', label: 'Contract', align: 'left', cell: (j) => <b className="font-semibold">{j.contractSymbol}</b> }, { key: 'entry', label: 'Entry', cell: (j) => price(j.entryPrice) }, { key: 'exit', label: 'Exit', cell: (j) => price(j.exitPrice) }, { key: 'pnl', label: 'Result', cell: (j) => pnl(j.realizedPnl) }, { key: 'r', label: 'R', cell: (j) => j.rMultiple?.toFixed(2) ?? NONE }, { key: 'why', label: 'Why it closed', align: 'left', hideOnPhone: true, cell: (j) => <span title={j.exitDetail ?? undefined}>{plain(j.exitReason)}</span> },
          { key: 'trace', label: <span className="sr-only">Trace</span>, cell: (j) => <Button size="sm" variant="outline" aria-label={`Follow ${j.contractSymbol}`} onClick={() => setTrace({ intent: j.intentId, name: j.contractSymbol })}>Follow</Button> },
        ]} />}</Wait></Section>
        <Profiles />
        {me.may('arm') && <Accounts />}
        <Section title="Learning" meta="It can raise the entry bar and never lower it under 70%."><Wait read={calibration} what="What was learned">{(c) => <DataTable caption="What each strategy has learned" rows={c} rowKey={(x) => x.key} empty={<span className="text-[13px] text-muted">Nothing learned yet.</span>} columns={[
          { key: 'strategy', label: 'Strategy', cell: (x) => <>{plain(x.strategyId)}<span className="block text-[12px] text-muted">{x.symbol}, {plain(x.regime)}</span></> }, { key: 'trades', label: 'Trades', cell: (x) => `${x.trades}${x.active ? '' : ` of ${x.sampleFloor}`}` }, { key: 'won', label: 'Won', cell: (x) => share(x.winRate == null ? null : x.winRate > 1 ? x.winRate / 100 : x.winRate) }, { key: 'bar', label: 'Entry bar', align: 'left', cell: (x) => (x.active ? (x.confidenceAdjustment > 0 ? `Raised by ${x.confidenceAdjustment}` : 'As it was') : 'Too few to judge') },
        ]} />}</Wait></Section>
      </div>
      <Trace of={trace} onClose={() => setTrace(null)} />
    </Page>
  );
}

function Profiles() {
  const me = useMe();
  const read = useRead(admin.execution.profiles, 'profiles', 15_000);
  const act = useAsk(read.refresh);
  const arm = (p: ExecutionProfileRow) => act.ask(p.enabled
    ? { title: `Disarm ${p.name}?`, effect: 'It opens nothing new. Its open positions are still looked after.', action: 'Disarm', reason: 'Why?', run: (r) => admin.execution.setEnabled(p.id, false, r), done: 'The profile is disarmed.' }
    : { title: `Arm ${p.name}?`, effect: `${p.agent} may open paper positions in the paper account of ${p.account.email}, at most ${p.policy.maxOrdersPerDay} orders and ${rupees(p.policy.maxLossPerDay)} loss a day. Paper only: no order reaches a broker.`, action: 'Arm', reason: 'Why?', type: 'ARM', run: (r) => admin.execution.setEnabled(p.id, true, r), done: 'The profile is armed.' });
  return (
    <Section title="Execution profiles" meta="Which agent may trade what, in which paper account">
      <Wait read={read} what="The profiles">{(rows) => <DataTable caption="Execution profiles" rows={rows} rowKey={(p) => p.id} empty={<span className="text-[13px] text-muted">No profile exists.</span>} columns={[
        { key: 'name', label: 'Profile', cell: (p) => <><b className="font-semibold">{p.name}</b><span className="block text-[12px] text-muted">{p.agent}, {p.strategyName ?? 'any strategy'}</span></> }, { key: 'market', label: 'Market', align: 'left', cell: (p) => p.symbol }, { key: 'account', label: 'Paper account', align: 'left', hideOnPhone: true, cell: (p) => p.account.email },
        { key: 'today', label: 'Decisions today', hideOnPhone: true, cell: (p) => count(p.intentsToday) }, { key: 'open', label: 'Open', cell: (p) => count(p.openPositions) }, { key: 'armed', label: 'State', align: 'left', cell: (p) => <State tone={p.enabled ? 'good' : 'none'}>{p.enabled ? 'Armed' : 'Not armed'}</State> },
        { key: 'do', label: <span className="sr-only">Change</span>, cell: (p) => <span className="flex justify-end gap-2">{p.enabled && <Button size="sm" variant="outline" onClick={() => act.ask({ title: `Run ${p.name} once?`, effect: 'The same pass the timer makes, with the same checks. It may open a paper position.', action: 'Run it once', danger: false, run: () => admin.execution.run(p.id), done: (a) => { const r = a as { outcome: string; reason: string }; return `${plain(r.outcome)}: ${r.reason}`; } })}>Run once</Button>}{me.may('arm') && <Button size="sm" variant={p.enabled ? 'outline' : 'danger'} onClick={() => arm(p)}>{p.enabled ? 'Disarm' : 'Arm'}</Button>}</span> },
      ]} />}</Wait>
      {!me.may('arm') && <p className="pt-2 text-[12px] text-muted">Only an owner can arm or disarm a profile. Anybody here can halt new entries.</p>}
      {act.window}
    </Section>
  );
}

/** Let agents trade a customer's paper account, and bind a profile to it. Owners only. */
function Accounts() {
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  useEffect(() => { const t = setTimeout(() => setAsked(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const read = useRead(asked.length >= 2 ? () => admin.execution.accounts(asked) : null, `accounts${asked}`, 60_000);
  const act = useAsk(read.refresh);
  const [bind, setBind] = useState<ExecutionAccountRow | null>(null);
  const [form, setForm] = useState({ name: '', agent: 'sentinel-alpha', symbol: 'NIFTY', lots: '1', minConfidence: '70' });
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));
  const lots = Number(form.lots); const sure = Number(form.minConfidence);
  const ready = form.name.trim() !== '' && form.agent.trim() !== '' && form.symbol.trim() !== '' && Number.isInteger(lots) && lots >= 1 && Number.isInteger(sure) && sure >= 70 && sure <= 100;
  const open = (a: ExecutionAccountRow) => { setForm({ name: `sentinel-alpha-nifty-${a.email.split('@')[0]!.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`, agent: 'sentinel-alpha', symbol: 'NIFTY', lots: '1', minConfidence: '70' }); setBind(a); };
  const save = () => { const a = bind; if (!a || !ready) return; setBind(null); act.ask({ title: `Bind ${form.name.trim()}?`, effect: `${form.agent} gets a profile for ${form.symbol} in the paper account of ${a.email}. It starts not armed.`, action: 'Bind the profile', danger: false, reason: 'Why?', run: (reason) => admin.execution.upsertProfile({ name: form.name.trim(), agent: form.agent.trim(), symbol: form.symbol.trim().toUpperCase(), accountUserId: a.id, accountScope: 'USER_PAPER', lots, minConfidence: sure, reason }), done: 'The profile is bound, not armed.' }); };
  const field = (k: keyof typeof form, label: string): ReactNode => <Field label={label}>{(c) => <TextInput {...c} value={form[k]} maxLength={80} inputMode={k === 'lots' || k === 'minConfidence' ? 'numeric' : undefined} onChange={(e) => set(k)(e.target.value)} />}</Field>;
  return (
    <Section title="Customer accounts" meta="Let a customer use agent paper trading, then bind a profile to their account.">
      <TextInput aria-label="Choose a customer" placeholder="Choose a customer: part of the email" maxLength={254} value={q} onChange={(e) => setQ(e.target.value)} className="mb-2 max-w-[340px]" />
      {asked.length >= 2 && <Wait read={read} what="The accounts">{(rows) => <DataTable caption="Customer accounts" rows={rows.slice(0, 20)} rowKey={(a) => a.id} empty={<span className="text-[13px] text-muted">Nobody has this address.</span>} columns={[
        { key: 'email', label: 'Email', cell: (a) => <b className="font-semibold">{a.email}</b> }, { key: 'on', label: 'Agent paper trading', align: 'left', cell: (a) => (a.agentPaperTradingEnabled ? <State tone="good">Allowed since {when(a.agentPaperTradingEnabledAt)}</State> : <State tone="none">Not allowed</State>) },
        { key: 'do', label: <span className="sr-only">Change</span>, cell: (a) => <span className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => act.ask({ title: a.agentPaperTradingEnabled ? 'Take the permission away?' : 'Allow agent paper trading?', effect: a.agentPaperTradingEnabled ? `Agents open nothing new in the paper account of ${a.email}.` : `Agents may trade the paper account of ${a.email} once a profile is bound and armed. Do this only when the person asked for it.`, action: a.agentPaperTradingEnabled ? 'Take it away' : 'Allow it', reason: 'Who asked for it?', run: (r) => admin.execution.setAgentTrading(a.id, !a.agentPaperTradingEnabled, r), done: 'It is changed.' })}>{a.agentPaperTradingEnabled ? 'Take away' : 'Allow'}</Button>{a.agentPaperTradingEnabled && <Button size="sm" variant="outline" onClick={() => open(a)}>Bind a profile</Button>}</span> },
      ]} />}</Wait>}
      <Dialog open={bind !== null} title="Bind a profile" onClose={() => setBind(null)} actions={<><Button disabled={!ready} onClick={save}>Go on</Button><Button variant="outline" onClick={() => setBind(null)}>Go back</Button></>}>
        <p>Its paper orders belong to {bind?.email} and show in their own StartOva.</p>{field('name', 'Profile name')}{field('agent', 'Agent')}{field('symbol', 'Market')}<div className="grid grid-cols-2 gap-3">{field('lots', 'Lots')}{field('minConfidence', 'Sure at least, 70 to 100')}</div>
      </Dialog>
      {act.window}
    </Section>
  );
}

const STAGE: Record<TradeStage, Tone> = { NOT_ACCEPTED: 'none', PLANNED: 'none', REFUSED: 'wait', APPROVED: 'good', SUBMITTED: 'good', OPEN: 'good', CLOSED: 'none', FAILED: 'bad' };
const WORD: Record<string, Tone> = { Active: 'good', Monitoring: 'good', Executing: 'good', Completed: 'none', Failed: 'bad', Off: 'none' };
const KINDS = [{ value: 'all', label: 'All' }, { value: 'traded', label: 'Traded' }, { value: 'refused', label: 'Refused' }, { value: 'failed', label: 'Failed' }];
const OF: Record<string, readonly TradeStage[]> = { traded: ['SUBMITTED', 'OPEN', 'CLOSED'], refused: ['REFUSED'], failed: ['FAILED'] };

/** Who found, approved and placed each paper trade, and why the others were not taken. It has no board yet, so it uses the shared parts. */
export function AgentTrades() {
  const span = useWindow();
  const [kind, setKind] = useAddress('kind', 'all');
  const read = useRead(() => admin.execution.agentActivity(span.value), String(span.value), 5_000);
  const held = useRead(admin.execution.positions, 'held', 3_000);
  // A position that opened or closed changes the story below, so that is read at once.
  const mark = held.data?.map((p) => `${p.positionId}:${p.state}`).join() ?? null;
  const seen = useRef<string | null>(null);
  const again = read.refresh;
  useEffect(() => { if (mark === null) return; if (seen.current !== null && seen.current !== mark) again(); seen.current = mark; }, [mark, again]);
  return (
    <Page id="agent-trades" title="Orders" context="Which agent trades, who decided, and why not" actions={span.picker}>
      <OrderTabs current="/agent-trades" />
      <div className="flex flex-col gap-6 pt-4">
        <Section title="Trading now" divider={false}><Positions id="Trading now" /></Section>
        <Wait read={read} what="What the agents did" height="h-[360px]">{(a: AgentActivity) => {
          const f = a.funnel;
          const rows = a.opportunities.filter((o) => kind === 'all' || OF[kind]?.includes(o.stage));
          return (
            <div className="flex flex-col gap-6">
              {a.switches.entriesHalted && <p role="status" className="rounded-control bg-amber-bg px-3 py-2.5 text-amber">New entries are halted{a.switches.haltReason ? `: ${a.switches.haltReason}` : '.'} Open positions are still managed.</p>}
              <Section title="From setup to trade" meta={`Last ${a.hours} h`} data-testid="agent-funnel"><Figures label="From setup to trade" items={[{ label: 'Setups seen', value: count(f.detected), note: 'Not trades' }, { label: 'Plans', value: count(f.planned), note: 'Accepted, not trades' }, { label: 'Approved', value: count(f.approved), note: 'Passed every check' }, { label: 'Orders', value: count(f.submitted) }, { label: 'Filled', value: count(f.filled) }, { label: 'Closed', value: count(f.closed), note: 'Opened in this window' }]} /><p className="pt-2 text-[12px] text-muted">{count(f.refused)} refused by a check, {count(f.failed)} failed. The Trader CEO said yes {count(f.ceoTradeVerdicts)} times; that only lets a setup try the checks ({a.switches.ceoMode} mode).</p></Section>
              <Section title="Agents"><DataTable caption="Agents" rows={a.agents} rowKey={(g) => g.id} empty={<span className="text-[13px] text-muted">No agent has a profile.</span>} columns={[
                { key: 'name', label: 'Agent', cell: (g) => <b className="font-semibold" data-testid={`agent-row-${g.id}`} data-status={g.status}>{g.name}</b> }, { key: 'state', label: 'State', align: 'left', cell: (g) => <State tone={WORD[g.status] ?? 'none'}>{g.status}</State> }, { key: 'means', label: 'What that means', align: 'left', hideOnPhone: true, cell: (g) => <span className="text-muted">{g.statusDetail}</span> }, { key: 'open', label: 'Open', cell: (g) => g.openPositions }, { key: 'armed', label: 'Armed', cell: (g) => g.armedProfiles }, { key: 'last', label: 'Last trade', cell: (g) => (g.lastTradeAt ? ago(g.lastTradeAt) : 'None here') },
              ]} /></Section>
              <Section title="Setups and what became of them" actions={<SegmentedControl label="Which setups" options={KINDS} value={kind} onChange={setKind} />}><DataTable caption="Setups" rows={rows} rowKey={(o) => `${o.path}-${o.id}`} empty={<span className="text-[13px] text-muted">None in this window.</span>} columns={[
                { key: 'time', label: 'Time', cell: (o) => when(o.at) }, { key: 'market', label: 'Market', align: 'left', cell: (o) => <span data-testid="agent-opportunity" data-stage={o.stage} data-symbol={o.symbol}><b className="font-semibold">{o.symbol}</b>{o.contract && <span className="block text-[12px] text-muted">{o.contract}</span>}</span> },
                { key: 'stage', label: 'What happened', align: 'left', cell: (o) => <><State tone={STAGE[o.stage]}>{o.stageLabel}</State>{o.exitReason && <span className="block text-[12px] text-muted">{plain(o.exitReason)}</span>}{o.ceoVerdict && <span className="block text-[12px] text-muted">Trader CEO: {plain(o.ceoVerdict)}</span>}</> },
                { key: 'found', label: 'Found by', align: 'left', hideOnPhone: true, cell: (o) => <>{o.identifiedBy.name}{o.setup && <span className="block text-[12px] text-muted">{o.setup}</span>}</> }, { key: 'approved', label: 'Approval', align: 'left', hideOnPhone: true, cell: (o) => o.authorizedBy }, { key: 'placed', label: 'Placed by', align: 'left', hideOnPhone: true, cell: (o) => (o.orderId ? o.executedBy.name : 'No order') },
                { key: 'why', label: 'Why', align: 'left', cell: (o) => <span className="block w-[300px] whitespace-normal text-[12px]">{o.reason ?? 'No reason was recorded.'}</span> },
              ]} /></Section>
              <p className="text-[12px] text-muted">What stopped a pass before a plan was made is on <To href="/execution">Execution</To>. Verdicts with every reason are in the <To href="/notebook?view=verdicts">Notebook</To>.</p>
            </div>
          );
        }}</Wait>
      </div>
    </Page>
  );
}
