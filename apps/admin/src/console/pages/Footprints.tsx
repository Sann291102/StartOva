'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Button, DataTable, Field, KeyValue, Section, SelectInput, Tag, TextInput } from '@startova/ui';
import { admin, type FootprintContractRow, type FootprintKindCount, type FootprintOverview, type FootprintSettings } from '@/lib/api';
import { useMe } from '../Frame';
import { Columns, Page, State, Tile, Tiles, Wait, useAddress, useAsk, useRead, type Tone } from '../parts';
import { ago, count, date, long, share, when } from '../words';

type Switch = 'futures' | 'options' | 'shares';
const KINDS: ReadonlyArray<{ kind: 'FUTURE' | 'OPTION' | 'SHARE'; set: Switch; name: string; note: string }> = [
  { kind: 'FUTURE', set: 'futures', name: 'F&O futures', note: 'Indices, two expiries. Every F&O stock, the nearest one.' },
  { kind: 'OPTION', set: 'options', name: 'Options', note: 'Calls and puts, from the price outwards.' },
  { kind: 'SHARE', set: 'shares', name: 'Shares', note: 'The stocks of the Intelligence stage, and those on the list below.' },
];
const WIDE: ReadonlyArray<{ key: 'indexStrikes' | 'indexExpiries' | 'stockStrikes'; label: string; hint: string }> = [
  { key: 'indexStrikes', label: 'Strikes on each side, index', hint: 'For every expiry of an index' },
  { key: 'indexExpiries', label: 'Expiries, index', hint: 'The nearest ones' },
  { key: 'stockStrikes', label: 'Strikes on each side, stock', hint: 'Nearest expiry. 0 is the strike at the price' },
];
const STATES: Record<string, [string, Tone]> = {
  RECORDING: ['Recording', 'good'], SUBSCRIBED_NO_TICKS: ['No trade yet', 'wait'], MARKET_CLOSED: ['Market closed', 'none'],
  UNSUBSCRIBED_BUDGET: ['No room', 'wait'], UNAVAILABLE_PROVIDER: ['Not available', 'bad'], NOT_COLLECTED: ['Not collected', 'none'],
};
const FEED: Record<string, [string, Tone]> = { connected: ['Connected', 'good'], connecting: ['Connecting', 'wait'], disconnected: ['Disconnected', 'bad'], auth: ['Login refused', 'bad'] };
const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.round(bytes / 1e3)} KB`);

/** What is collected for the footprint charts, how well, and the three switches and the list of shares. */
export function Footprints() {
  const me = useMe(), may = me.may('collect');
  const read = useRead(admin.footprint.overview, 'footprint', 10_000);
  const ask = useAsk(read.refresh);
  const done = (what: string) => (a: unknown) => ((a as { active: boolean }).active ? what : `${what} The recorder does not answer; it takes this over by itself when it is back.`);

  return (
    <Page id="footprints" title="Footprints" context="What is collected for the footprint charts, and how well">
      <Wait read={read} what="The collection" height="h-[420px]">{(d) => {
        const h = d.health, all = h ? Object.values(h.kinds) : [], sum = (k: keyof FootprintKindCount) => all.reduce((n, x) => n + x[k], 0);
        const [feed, feedTone] = h ? FEED[h.feed.state] ?? [h.feed.state, 'none' as const] : ['', 'none' as const];
        // Without a price or a contract nothing can be asked for, so that is missing too.
        const missing = sum('missing') + sum('silent');
        const flip = (k: (typeof KINDS)[number]) => {
          const on = d.settings[k.set];
          ask.ask({
            title: on ? `Stop collecting ${k.name.toLowerCase()}?` : `Collect ${k.name.toLowerCase()} again?`,
            effect: on ? 'Nothing more of them is recorded from now on, for anybody. What is saved stays. The time until you switch it on again is missing for good.' : 'They are asked for at once, as far as there is room. What traded meanwhile stays missing.',
            action: on ? 'Stop it' : 'Collect them', danger: on, reason: 'Why?',
            run: (reason) => admin.footprint.change({ [k.set]: !on }, reason), done: done(on ? `${k.name} are no longer collected.` : `${k.name} are collected again.`),
          });
        };
        return (
          <div className="flex flex-col gap-6">
            {!h && <p role="alert" data-testid="fp-admin-down" className="rounded-control bg-amber-bg px-3 py-2 text-amber">{d.why === 'off' ? 'The recorder is switched off on the server (FOOTPRINT_RECORDER). Nothing is collected; the settings below are kept for later.' : 'The recorder does not answer. What it does right now is not known; the settings below are the saved ones.'}</p>}
            {h?.fault && Date.now() - h.fault.at < 3_600_000 && <p role="alert" data-testid="fp-admin-fault" className="rounded-control bg-amber-bg px-3 py-2 text-amber">{h.fault.what}. {when(h.fault.at)}{h.fault.count > 1 ? `, ${h.fault.count} times` : ''}.</p>}
            {h && (
              <Tiles label="Now">
                <Tile label="Collected" value={count(sum('active'))} note={`of ${count(sum('wanted'))} wanted`} />
                <Tile label="With trades today" value={count(sum('recording'))} note={h.marketOpen ? 'Market open' : 'Market closed'} tone={h.marketOpen && sum('recording') === 0 ? 'bad' : undefined} />
                <Tile label="Last trade" value={ago(h.lastTradeAt, h.now)} note={h.delayMs === null ? 'Nothing was heard yet' : `Read ${long(h.delayMs)} after it happened`} tone={h.marketOpen && h.now - (h.lastTradeAt ?? 0) > 60_000 ? 'bad' : undefined} />
                <Tile label="Volume recorded" value={h.volume.exchange > 0 ? share(Math.min(1, h.volume.recorded / h.volume.exchange), 1) : 'Not known'} note={h.volume.missed > 0 ? `${count(h.volume.missed)} traded unheard` : 'Of what the exchange counted today'} />
                <Tile label="No room" value={count(sum('noRoom'))} note="Wanted, and not on the connection" />
                <Tile label="Missing or silent" value={count(missing)} note="No contract, no price, or no packet" tone={missing > 0 && h.marketOpen ? 'wait' : undefined} />
              </Tiles>
            )}
            <Columns side={
              <>
                {h && <Section title="Health" divider={false}><KeyValue items={[
                  { label: 'Data connection', value: <State tone={feedTone}>{feed}</State> },
                  ...(h.feed.reason ? [{ label: 'Why', value: h.feed.reason }] : []),
                  { label: 'Saving', value: h.storage.ok ? <State tone="good">Works</State> : <State tone="bad">{h.storage.reason}</State> },
                  { label: 'Last saved', value: h.storage.savedAt ? when(h.storage.savedAt) : 'Not yet' },
                  { label: 'Waiting to be saved', value: `${count(h.storage.waiting)} minutes` },
                  ...(h.testData ? [{ label: 'Source', value: <Tag tone="accent">TEST DATA</Tag> }] : []),
                ]} /></Section>}
                {h && <Section title="Places on the connection"><KeyValue items={[
                  { label: 'All', value: count(h.connection.limit) },
                  { label: 'Prices of the app', value: count(h.connection.prices) },
                  { label: 'Footprints', value: count(h.connection.footprints) },
                  { label: 'Opened by people', value: count(h.requested) },
                  { label: 'Kept for them', value: count(h.connection.keptForRequests) },
                  { label: 'Kept free', value: count(h.connection.keptFree) },
                ]} /><p className="pt-2 text-[12px] text-muted">A share whose price the app shows anyway takes no place of its own.</p></Section>}
                <Section title="Storage">{d.storage ? <KeyValue items={[
                  { label: 'On disk', value: size(d.storage.bytes) },
                  { label: 'Minutes, about', value: count(d.storage.minutes) },
                  { label: 'Today', value: count(d.storage.today) },
                  { label: 'Oldest', value: d.storage.oldest ? date(d.storage.oldest) : 'None' },
                  { label: 'Kept for', value: d.storage.keptDays === 0 ? 'Always' : `${d.storage.keptDays} days` },
                ]} /> : <p className="text-[13px] text-muted">The size cannot be read right now.</p>}</Section>
              </>
            }>
              <Section title="What is collected" meta={d.changedAt ? `Changed ${when(d.changedAt)}` : 'Never changed'} divider={false}>
                <DataTable caption="What is collected" rows={KINDS} rowKey={(k) => k.kind} columns={[
                  { key: 'name', label: 'Kind', cell: (k) => <span><b className="font-semibold">{k.name}</b><span className="block text-[12px] text-muted">{k.note}</span></span> },
                  ...(h ? ([['wanted', 'Wanted'], ['active', 'Asked for'], ['recording', 'With trades'], ['silent', 'Silent'], ['noRoom', 'No room'], ['missing', 'Missing']] as const).map(([key, label]) => ({ key, label, cell: (k: (typeof KINDS)[number]) => <span data-testid={`fp-${k.kind}-${key}`}>{count(h.kinds[k.kind][key])}</span> })) : []),
                  { key: 'on', label: 'State', align: 'left', cell: (k) => <State tone={d.settings[k.set] ? 'good' : 'none'}>{d.settings[k.set] ? 'On' : 'Off'}</State> },
                  ...(may ? [{ key: 'do', label: <span className="sr-only">Change</span>, cell: (k: (typeof KINDS)[number]) => <Button size="sm" variant="outline" aria-label={`${d.settings[k.set] ? 'Stop' : 'Start'} ${k.name}`} onClick={() => flip(k)}>{d.settings[k.set] ? 'Stop' : 'Start'}</Button> }] : []),
                ]} />
                <p className="pt-2 text-[12px] text-muted">In this order: index futures, stock futures, what people opened, index options, stock options, shares. When the room ends, the last ones wait.</p>
              </Section>
              <Breadth d={d} may={may} onChange={(next, words) => ask.ask({ title: 'Change how wide options are collected?', effect: <>{words}. Strikes that fall out are no longer recorded; what is saved stays.</>, action: 'Change it', danger: false, reason: 'Why?', run: (reason) => admin.footprint.change(next, reason), done: done('The breadth is changed.') })} />
              <Shares d={d} may={may}
                onAdd={(symbol) => ask.ask({ title: `Collect footprints of ${symbol}?`, effect: 'It is recorded from now on, as far as there is room. Shares never take a place from futures or options.', action: 'Add it', danger: false, reason: 'Why this one?', run: (reason) => admin.footprint.addShare(symbol, reason), done: done(`${symbol} is on the list.`) })}
                onRemove={(symbol) => ask.ask({ title: `Take ${symbol} off the list?`, effect: 'Its footprint is no longer recorded. What is saved stays.', action: 'Take it off', reason: 'Why?', run: (reason) => admin.footprint.removeShare(symbol, reason), done: done(`${symbol} is off the list.`) })} />
              {h && <Contracts />}
            </Columns>
          </div>
        );
      }}</Wait>
      {ask.window}
    </Page>
  );
}

function Breadth({ d, may, onChange }: { d: FootprintOverview; may: boolean; onChange: (next: Partial<FootprintSettings>, words: string) => void }) {
  const [typed, setTyped] = useState<Partial<Record<(typeof WIDE)[number]['key'], string>>>({});
  const saved = JSON.stringify(WIDE.map((w) => d.settings[w.key]));
  useEffect(() => setTyped({}), [saved]);
  const next = WIDE.filter((w) => typed[w.key] !== undefined && Number(typed[w.key]) !== d.settings[w.key]);
  const fits = next.every((w) => { const n = Number(typed[w.key]), [low, high] = d.limits[w.key]; return typed[w.key] !== '' && Number.isInteger(n) && n >= low && n <= high; });
  return (
    <Section title="How wide options are collected">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); if (next.length && fits) onChange(Object.fromEntries(next.map((w) => [w.key, Number(typed[w.key])])), next.map((w) => `${w.label}: ${typed[w.key]} instead of ${d.settings[w.key]}`).join('; ')); }}>
        <div className="grid gap-3 min-[760px]:grid-cols-3">
          {WIDE.map((w) => <Field key={w.key} label={w.label} hint={`${w.hint}. ${d.limits[w.key][0]} to ${d.limits[w.key][1]}.`}>{(c) => <TextInput {...c} type="number" min={d.limits[w.key][0]} max={d.limits[w.key][1]} disabled={!may} value={typed[w.key] ?? String(d.settings[w.key])} onChange={(e) => setTyped({ ...typed, [w.key]: e.target.value })} />}</Field>)}
        </div>
        {may && <Button type="submit" className="self-start" disabled={next.length === 0 || !fits}>Change the breadth</Button>}
      </form>
    </Section>
  );
}

function Shares({ d, may, onAdd, onRemove }: { d: FootprintOverview; may: boolean; onAdd: (symbol: string) => void; onRemove: (symbol: string) => void }) {
  const [name, setName] = useState('');
  const known = new Map(d.health?.shares.map((s) => [s.name, s]));
  // What the stage has is collected anyway, so taking it off the list would change nothing.
  const stage = new Set(d.health?.stage), others = d.settings.shareList.filter((s) => !stage.has(s));
  const add = (e: FormEvent) => { e.preventDefault(); const symbol = name.trim().toUpperCase(); if (symbol) { onAdd(symbol); setName(''); } };
  return (
    <Section title="Shares on the list" meta={`${count(others.length)} of ${count(d.limits.shareList - d.settings.shareList.length + others.length)}`}>
      {stage.size > 0 && <p className="pb-3 text-[13px] text-muted" data-testid="fp-stage">{d.settings.shares ? `The ${count(stage.size)} stocks of the Intelligence stage are always collected, and take no place on the connection.` : `Shares are switched off, also the ${count(stage.size)} stocks of the Intelligence stage.`} This list is for other shares.</p>}
      {may && <form onSubmit={add} className="flex flex-wrap gap-2 pb-3"><TextInput aria-label="Symbol of a share" placeholder="Symbol, or BSE:SYMBOL" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} className="max-w-[260px]" /><Button type="submit" disabled={!name.trim()}>Add</Button></form>}
      {others.length === 0 ? <p className="text-[13px] text-muted">{stage.size > 0 ? 'No other share is on the list.' : 'No share is collected.'}</p> : (
        <ul className="flex flex-wrap gap-1.5" data-testid="fp-shares">
          {others.map((s) => {
            const k = known.get(s), note = !k ? null : !k.listed ? 'not on the exchange' : !k.fno ? 'no F&O' : null;
            return (
              <li key={s} data-share={s} className="inline-flex min-h-[32px] items-center gap-1.5 rounded-tag border border-border2 pl-2.5 pr-1 text-[13px]">
                <span className={k?.recording ? 'font-semibold' : undefined}>{s}</span>
                {note && <span className={k?.listed ? 'text-[12px] text-muted' : 'text-[12px] text-amber'}>{note}</span>}
                {may && <button type="button" aria-label={`Take ${s} off the list`} onClick={() => onRemove(s)} className="grid h-7 w-7 place-items-center rounded-tag text-muted hover:bg-hover hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">×</button>}
              </li>
            );
          })}
        </ul>
      )}
      <p className="pt-2 text-[12px] text-muted">Bold: a trade of today is recorded. Stocks with futures and options are the most useful, because their contracts are collected too.</p>
    </Section>
  );
}

/** Every wanted contract with its state, and the reason when it is left out. */
function Contracts() {
  const [state, setState] = useAddress('state', 'UNAVAILABLE_PROVIDER');
  const [text, setText] = useState(''), [words, setWords] = useState('');
  useEffect(() => { const t = setTimeout(() => setWords(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const read = useRead(() => admin.footprint.contracts({ state: state === 'all' ? undefined : state, q: words || undefined, limit: 100 }), `contracts|${state}|${words}`, 15_000);
  return (
    <Section title="Contracts">
      <div className="flex flex-wrap gap-2 pb-3">
        <SelectInput aria-label="State" value={state} onChange={(e) => setState(e.target.value)} className="max-w-[200px]"><option value="all">Every state</option>{Object.entries(STATES).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}</SelectInput>
        <TextInput aria-label="Search contracts" placeholder="NIFTY 25000 CE" maxLength={40} value={text} onChange={(e) => setText(e.target.value)} className="max-w-[260px]" />
      </div>
      <Wait read={read} what="The contracts">{(c) => (
        <>
          <DataTable<FootprintContractRow> caption="Contracts" rows={c.items} rowKey={(r) => r.key} maxHeight={420} empty={<span className="text-[13px] text-muted">None in this state.</span>} columns={[
            { key: 'name', label: 'Contract', cell: (r) => <span title={r.key}>{r.name}</span> },
            { key: 'state', label: 'State', align: 'left', cell: (r) => { const [label, tone] = STATES[r.coverageState] ?? [r.coverageState, 'none' as const]; return <State tone={tone}>{label}</State>; } },
            { key: 'last', label: 'Last trade', cell: (r) => when(r.lastTradeAt) },
            { key: 'why', label: 'Why', align: 'left', cell: (r) => <span className="text-[12px] text-muted">{r.coverageReason}</span> },
          ]} />
          {c.matched > c.items.length && <p className="pt-2 text-[12px] text-muted">{count(c.items.length)} of {count(c.matched)}.</p>}
        </>
      )}</Wait>
    </Section>
  );
}
