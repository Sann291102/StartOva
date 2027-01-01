'use client';

import { DataTable, KeyValue, Section, cn } from '@startova/ui';
import { admin, type RegistryProcessRow } from '@/lib/api';
import { useMe } from '../Frame';
import { LiveLine, useNow } from '../Room';
import { Bars, Columns, DAYS, Orb, Page, State, Tile, Tiles, To, Wait, useRead, useWindow, type Tone } from '../parts';
import { ago, count, date, long, plain, took } from '../words';
import { seen } from './Agents';
import { hourBars } from './Overview';

const TONE: Record<string, Tone> = { up: 'good', down: 'bad', unknown: 'none' };
/** What a job's state means here. "Silent" is said as it is: nothing was reported, which is not the same as idle. */
const WORD: Record<string, [string, Tone]> = { working: ['Working', 'good'], idle: ['Waiting', 'good'], late: ['Late', 'wait'], failed: ['Failed', 'bad'], offline: ['Market closed', 'none'], off: ['Switched off', 'none'], silent: ['Not measured', 'none'] };
/** A route as a person would call it. */
const page = (method: string, path: string) => `${method === 'GET' ? '' : `${plain(method)} `}${path}`;

function Service({ p }: { p: RegistryProcessRow }) {
  const s = p.status ?? 'unknown';
  const delay = p.probeLatencyMs;
  return (
    <li data-testid="service" data-service={p.id} data-status={s} className={cn('min-w-0 rounded-[14px] border bg-card px-4 py-3.5', s === 'down' ? 'border-down' : 'border-border')}>
      <span className="flex items-center gap-2"><Orb tone={TONE[s]!} beat={s === 'up'} /><b className="min-w-0 flex-1 truncate font-semibold">{p.name ?? p.id}</b></span>
      <b className={cn('block truncate pt-1 text-[21px] leading-8', s === 'down' ? 'text-down-text' : s === 'up' ? 'text-text' : 'text-[16px] text-muted')}>{s === 'down' ? 'Not answering' : s === 'unknown' ? 'Not measured' : delay == null ? 'Up' : took(delay)}</b>
      <span className="line-clamp-2 text-[12px] text-muted" title={p.reason}>{p.lastProbedAt ?? p.lastProbeAt ? `Asked ${ago(p.lastProbedAt ?? p.lastProbeAt)}` : p.reason}</span>
    </li>
  );
}

/** What works, what is late, what is silent (board "Admin-Live-Health"). */
export function Health() {
  const me = useMe();
  const span = useWindow();
  const now = useNow();
  const server = useRead(admin.health, 'health', 10_000);
  const traffic = useRead(() => admin.apiTimeseries(span.value), `t${span.value}`, 60_000);
  const routes = useRead(() => admin.routeStats(span.value), `r${span.value}`, 60_000);
  const signins = useRead(me.may('audit') ? () => admin.auditTotals(24) : null, 'signins', 60_000);
  const jobs = (now.registry.data?.components ?? []).filter((c) => c.cadenceMs !== null && c.layer === 'infrastructure');
  const kinds = signins.data?.kinds ?? [];
  const of = (...names: string[]) => kinds.filter((k) => names.includes(k.eventType)).reduce((n, k) => n + k.count, 0);
  return (
    <div>
      <div className="px-5 max-[760px]:px-4"><LiveLine now={now} /></div>
      <Page id="health" title="Health" context={now.processes ? `${now.up} of ${now.known.length} services are up` : undefined} actions={span.picker}>
        <Wait read={now.registry} what="The services" height="h-[130px]">{(r) => <ul aria-label="Services" className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr))]">{r.processes.map((p) => <Service key={p.id} p={p} />)}</ul>}</Wait>
        <div className="pt-6"><Columns side={<>
          <Section title="Background jobs" divider={false}><Wait read={now.registry} what="The jobs">{() => <DataTable caption="Background jobs" rows={jobs} rowKey={(j) => j.id} empty={<span className="text-[13px] text-muted">None registered.</span>} columns={[
            { key: 'job', label: 'Job', cell: (j) => <span title={`${j.reason}. ${j.trigger}`} className="flex items-center gap-2"><Orb tone={WORD[j.word]?.[1] ?? 'none'} />{j.name}</span> },
            { key: 'last', label: 'Last ran', cell: (j) => (j.word === 'off' || j.word === 'failed' ? WORD[j.word]![0] : seen(j) ? ago(seen(j)) : 'Not measured') },
          ]} />}</Wait></Section>
          {me.may('audit') && <Section title="Sign-ins, 24 h" actions={<To href="/audit?group=signin">Audit</To>}><Wait read={signins} what="The sign-ins">{() => <KeyValue items={[{ label: 'Good', value: count(of('user.login.success')) }, { label: 'Refused', value: count(of('user.login.failure', 'user.login.locked')) }]} />}</Wait></Section>}
          <Section title="This server"><Wait read={server} what="The server">{(h) => <KeyValue items={[
            ...h.services.map((s) => ({
              label: s.name === 'postgres' ? 'Database' : s.name === 'startova-ai' ? 'StartOva AI' : s.name === 'market-data' ? 'Market data' : s.name === 'sentinel' ? 'Sentinel' : s.name,
              value: s.status === 'up' ? <State tone="good">Up, {took(s.latencyMs)}{s.brain ? ` · ${s.brain}` : ''}</State> : <State tone="bad">{s.error === 'unconfigured' ? 'No URL configured' : 'Not answering'}</State>,
            })),
            { label: 'Language model', value: h.llm?.available ? <State tone="good">Available</State> : <State tone="bad">None configured</State> },
            { label: 'Running for', value: long(h.uptimeSeconds * 1000) }, { label: 'Memory', value: `${count(h.memoryMb)} MB` }, { label: 'Failed requests, 5 min', value: h.serverErrorsLast5m < 0 ? 'Not measured' : count(h.serverErrorsLast5m) },
            { label: 'Oldest waiting order', value: h.oldestPendingOrder ? ago(h.oldestPendingOrder.placedAt) : 'None' }, { label: 'Runtime', value: `Node ${h.nodeVersion.replace(/^v/, '')}` },
          ]} />}</Wait></Section>
        </>}>
          <Section title="Requests by hour" divider={false}><Wait read={traffic} what="The requests">{(rows) => <Bars rows={hourBars(rows)} label="Requests by hour" />}</Wait></Section>
          <Section title="Slowest and failing"><Wait read={routes} what="The routes">{(rows) => <DataTable caption="Slowest and failing" maxHeight={420} rows={[...rows].sort((a, b) => b.errors - a.errors || b.avgMs - a.avgMs).slice(0, 40)} rowKey={(r) => `${r.method} ${r.path}`} empty={<span className="text-[13px] text-muted">No request in this window.</span>} columns={[
            { key: 'page', label: 'Page or action', cell: (r) => <span className="block max-w-[420px] truncate font-mono text-[12px]" title={r.path}>{page(r.method, r.path)}</span>, sortBy: (r) => r.path }, { key: 'calls', label: 'Calls', cell: (r) => count(r.count), sortBy: (r) => r.count },
            { key: 'usual', label: 'Usual time', cell: (r) => took(r.avgMs), sortBy: (r) => r.avgMs }, { key: 'worst', label: 'Slowest', hideOnPhone: true, cell: (r) => took(r.maxMs), sortBy: (r) => r.maxMs }, { key: 'failed', label: 'Failed', cell: (r) => <span className={r.errors > 0 ? 'text-down-text' : undefined}>{count(r.errors)}</span>, sortBy: (r) => r.errors },
          ]} />}</Wait></Section>
          <Connections />
        </Columns></div>
      </Page>
    </div>
  );
}

const LINK: Record<string, Tone> = { healthy: 'good', active: 'good', idle: 'none', stale: 'wait', degraded: 'wait', failing: 'bad' };
function Connections() {
  const read = useRead(admin.connections.list, 'connections', 20_000);
  return <Section title="Between the services" meta="24 hours"><Wait read={read} what="The connections">{(d) => <DataTable caption="Connections" maxHeight={420} rows={[...d.items].sort((a, b) => b.failures24h - a.failures24h || b.messages24h - a.messages24h)} rowKey={(c) => c.id} empty={<span className="text-[13px] text-muted">None registered.</span>} columns={[
    { key: 'what', label: 'From and to', cell: (c) => <span title={c.reason}>{plain(c.from.replace(/[.]/g, ' '))} to {plain(c.to.replace(/[.]/g, ' ')).toLowerCase()}<span className="block max-w-[330px] truncate text-[12px] text-muted">{c.carries}</span></span> }, { key: 'state', label: 'State', align: 'left', cell: (c) => <State tone={LINK[c.status] ?? 'none'}>{LINK[c.status] ? plain(c.status) : 'Not measured'}</State> },
    { key: 'messages', label: 'Messages', cell: (c) => count(c.messages24h) }, { key: 'failed', label: 'Failed', cell: (c) => <span title={c.lastError ?? undefined} className={c.failures24h > 0 ? 'text-down-text' : undefined}>{count(c.failures24h)}</span> }, { key: 'wait', label: 'Usual wait', hideOnPhone: true, cell: (c) => took(c.latencyMeanMs15m) },
  ]} />}</Wait></Section>;
}

const CASES = [
  { when: 'Live', label: (via: string) => `Data via ${via}.`, prices: 'As they arrive' }, { when: 'Late by some minutes', label: () => 'Delayed, with the minutes', prices: 'That many minutes old' },
  { when: 'Late, just started', label: () => 'Delayed prices starting', prices: 'None yet' }, { when: 'Feed is down', label: () => 'Prices unavailable', prices: 'None' },
];
/** What customers see, and how many people see it (board "Admin-Market-Data"). Counts only, never who. */
export function PriceDisplay() {
  const span = useWindow(DAYS([7, 30, 90]), '30');
  const read = useRead(() => admin.audience(span.value), String(span.value), 60_000);
  return (
    <Page id="price-display" title="Price display" context="What customers see, and how many people see it" actions={span.picker}>
      <Wait read={read} what="The count of people" height="h-[360px]">{(d) => {
        const days = [...d.days].reverse(); const people = (x: { live: number; delayed: number }) => x.live + x.delayed;
        const top = days.reduce((a, b) => (people(b) > people(a) ? b : a), days[0]!); const today = days[days.length - 1]!;
        const live = d.policy.mode === 'live'; const most = Math.max(1, ...days.map(people));
        return (
          <div className="flex flex-col gap-6">
            <Tiles label="Now"><Tile label="Shown now" value={live ? 'Live prices' : `Late by ${d.policy.delayMinutes} minutes`} note="Set on the server" /><Tile label="Source" value={d.policy.via} note={`"Data via ${d.policy.via}." is on every page`} /><Tile label="Saw prices today" value={many(people(today))} note="Signed-in customers, counted once" /><Tile label="Most in one day" value={many(people(top))} note={people(top) > 0 ? date(`${top.day}T12:00:00Z`) : 'None in this time'} /></Tiles>
            <Section title="People who saw prices, each day" meta="Counts only. No names are kept.">
              <div aria-hidden="true" className="flex h-[130px] items-end gap-[3px]">{days.map((x) => <span key={x.day} title={`${x.day}: ${people(x)}`} className="min-w-0 flex-1 rounded-t-[2px] bg-fill" style={{ height: `${Math.max(people(x) > 0 ? 3 : 0, (people(x) / most) * 126)}px` }} />)}</div>
              <p className="flex justify-between pt-1.5 text-[12px] text-muted"><span>{date(`${days[0]!.day}T12:00:00Z`)}</span><span>{date(`${today.day}T12:00:00Z`)}</span></p>
              <table className="sr-only"><caption>People who saw prices</caption><thead><tr><th>Day</th><th>People</th></tr></thead><tbody>{days.map((x) => <tr key={x.day}><td>{x.day}</td><td>{people(x)}</td></tr>)}</tbody></table>
            </Section>
            <Columns side={<><Section title="Change how prices are shown" divider={false}><p className="pb-2 text-[13px]">This is set in the server&apos;s settings, not on this page. That is on purpose: a licence decides it.</p><KeyValue items={[{ label: 'Setting now', value: live ? 'Live' : `Late by ${d.policy.delayMinutes} minutes` }, { label: 'Can be', value: 'Live, or late by some minutes' }, { label: 'Changed by', value: 'Whoever runs the server' }]} /></Section><Section title="Why we count people"><p className="text-[13px]">Exchanges charge by the number of people who see prices. This is that number.</p></Section></>}>
              <Section title="What a customer sees in each case" divider={false}><DataTable caption="What a customer sees" rows={CASES} rowKey={(c) => c.when} columns={[{ key: 'when', label: 'When', cell: (c) => <b className="font-semibold">{c.when}</b> }, { key: 'label', label: 'The label says', align: 'left', cell: (c) => c.label(d.policy.via) }, { key: 'prices', label: 'Prices', align: 'left', cell: (c) => c.prices }]} /></Section>
            </Columns>
          </div>
        );
      }}</Wait>
    </Page>
  );
}
const many = (n: number) => `${count(n)} ${n === 1 ? 'person' : 'people'}`;
