'use client';

import { useQuery } from '@tanstack/react-query';
import { Change, DataTable, Section, UiLink, buttonClasses, type DataColumn } from '@startova/ui';
import { StockName } from '@/components/markets/StockName';
import { fmt } from '@/lib/format';
import { useDhanLiveFeed } from '@/lib/hooks/useDhanLiveFeed';
import { known, valueCr } from '@/lib/markets/stocks';
import { useFreshness } from '@/lib/markets/useFreshness';
import { fetchKnowledgeGraph, fetchPeerResearch } from '@/lib/research/api';
import { asOfDate, compactMoney, multiple, percent } from '@/lib/research/format';
import type { KnowledgeGraphRelation, PeerComparisonRow, ResearchSnapshot } from '@/lib/research/types';
import { Given, Missing, Part, Rows } from './Part';

/** Four kinds of owner, by the board. Not green and red: an owner is no direction. */
const SHADES = ['var(--fill)', 'var(--brand-to)', 'var(--green)', 'var(--flat)', 'var(--amber)', 'var(--muted)'];

/** Board "Research-People". */
export function PeopleTab({ snapshot }: { snapshot: ResearchSnapshot }) {
  const { symbol } = snapshot;
  return (
    <>
      <div className="grid grid-cols-2 gap-8 max-[1000px]:grid-cols-1">
        <Section title="Shareholding" meta={snapshot.ownership.available ? `As of ${asOfDate(snapshot.ownership.data.asOf)}` : undefined} divider={false}>
          <Given section={snapshot.ownership}>
            {({ categories }) => (
              <>
                <div aria-hidden="true" className="mb-2 flex h-[42px] gap-[3px]">{categories.map((c, i) => <span key={c.holder} style={{ flex: c.percent, background: SHADES[i % SHADES.length] }} />)}</div>
                <Rows caption="Shareholding" head={['Holder', 'Share']} rows={categories.map((c, i) => ({ key: c.holder, cells: [<span key="h" className="flex items-center gap-2"><span aria-hidden="true" className="h-3 w-3" style={{ background: SHADES[i % SHADES.length] }} />{c.holder}</span>, percent(c.percent)] }))} />
              </>
            )}
          </Given>
        </Section>
        <div>
          <Section title="Largest holders" divider={false}>
            {snapshot.ownership.available && snapshot.ownership.data.topHolders.length ? <Rows caption="Largest holders" head={['Holder', 'Share']} rows={snapshot.ownership.data.topHolders.map((h) => ({ key: h.holder, cells: [h.holder, percent(h.percent)] }))} /> : <p className="text-[13px] text-muted">The source does not publish names.</p>}
          </Section>
          <Section title="Business and segments" className="mt-5">
            <Given section={snapshot.segments}>{(list) => <>{list.map((s) => <Rows key={s.dimension + s.periodEnd} caption={`Revenue by ${s.dimension}`} head={[s.dimension === 'business' ? 'Business' : 'Region', `Revenue, ${s.periodEnd}`]} rows={s.rows.map((r) => ({ key: r.name, cells: [r.name, r.revenue === undefined ? <Missing key="r" /> : compactMoney(r.revenue, s.currency)] }))} />)}</>}</Given>
          </Section>
        </div>
      </div>
      <div className="mt-5 grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 max-[1100px]:grid-cols-1">
        <Peers symbol={symbol} />
        <Graph symbol={symbol} />
      </div>
    </>
  );
}

function Peers({ symbol }: { symbol: string }) {
  const q = useQuery({ queryKey: ['research', 'peers', symbol, 'annual'], queryFn: () => fetchPeerResearch(symbol, 'annual'), staleTime: 10 * 60_000, retry: 1 });
  const { stocks } = useDhanLiveFeed();
  const fresh = useFreshness();
  const price = new Map((stocks ?? []).map((s) => [s.symbol, s]));
  const figure = (n: number | undefined, text: (n: number) => string) => (n === undefined ? <Missing>–</Missing> : text(n));
  const columns: DataColumn<PeerComparisonRow>[] = [
    { key: 'company', label: 'Company', align: 'left', sortBy: (p) => p.symbol, cell: (p) => <StockName symbol={p.symbol} quote={price.get(p.symbol)} sector={p.name} fresh={fresh} /> },
    { key: 'price', label: 'Price', sortBy: (p) => price.get(p.symbol)?.ltp, cell: (p) => { const n = price.get(p.symbol)?.ltp; return known(n) ? fmt(n) : '–'; } },
    { key: 'day', label: 'Day', sortBy: (p) => price.get(p.symbol)?.changePct, cell: (p) => <Change value={price.get(p.symbol)?.changePct} /> },
    { key: 'pe', label: 'P/E', sortBy: (p) => p.metrics.pe, cell: (p) => figure(p.metrics.pe, multiple) },
    { key: 'pb', label: 'P/B', hideOnPhone: true, sortBy: (p) => p.metrics.pb, cell: (p) => figure(p.metrics.pb, multiple) },
    { key: 'roe', label: 'ROE', hideOnPhone: true, sortBy: (p) => p.metrics.roe, cell: (p) => figure(p.metrics.roe, (n) => percent(n, 1)) },
    { key: 'value', label: 'Value, Cr', hideOnPhone: true, sortBy: (p) => { const s = price.get(p.symbol); return s ? valueCr(s) : null; }, cell: (p) => { const s = price.get(p.symbol); const v = s ? valueCr(s) : null; return v === null ? '–' : Math.round(v).toLocaleString('en-IN'); } },
  ];
  const peers = q.data?.available ? q.data.data.peers : [];
  return (
    <Section title="Peers" meta={q.data?.available ? (q.data.data.subject.industry ?? q.data.data.subject.sector) : undefined} actions={peers.length > 0 && <UiLink href={`/research/compare?symbols=${[symbol, ...peers.filter((p) => p.symbol !== symbol).slice(0, 3).map((p) => p.symbol)].map(encodeURIComponent).join(',')}`} className={buttonClasses({ variant: 'outline' })}>Compare on chart</UiLink>}>
      <Part query={q} what="The peers">
        {(d) => (
          <>
            <DataTable caption={`Peers of ${symbol}`} columns={columns} rows={d.peers} rowKey={(p) => p.symbol} selectedKey={symbol} empty="No other company of this kind has been opened in Research yet." />
            <p className="pt-2 text-[12px] text-muted">Only companies whose figures StartOva has already read are compared.</p>
          </>
        )}
      </Part>
    </Section>
  );
}

const W = 330;
const H = 250;
function Graph({ symbol }: { symbol: string }) {
  const q = useQuery({ queryKey: ['research', 'graph', symbol], queryFn: () => fetchKnowledgeGraph(symbol), staleTime: 30_000, retry: 1 });
  return (
    <Section title="Knowledge graph" meta="What this company is linked to">
      <Part query={q} what="The links">
        {({ relationships }) => {
          const shown: KnowledgeGraphRelation[] = [...relationships].sort((a, b) => b.weight - a.weight).slice(0, 6);
          if (!shown.length) return <p className="text-[13px] text-muted">No links are known yet.</p>;
          const at = (i: number) => { const a = (i / shown.length) * 2 * Math.PI - Math.PI / 2; return [W / 2 + Math.cos(a) * 112, H / 2 + Math.sin(a) * 88] as const; };
          return (
            <>
              <svg viewBox={`0 0 ${W} ${H}`} aria-hidden="true" className="w-full max-w-[420px]">
                {shown.map((r, i) => { const [x, y] = at(i); return <g key={i}><line x1={W / 2} y1={H / 2} x2={x} y2={y} className="stroke-border2" /><circle cx={x} cy={y} r={6} fill="var(--brand-to)" /><text x={x} y={y - 12} textAnchor="middle" className="fill-text text-[11px]">{r.targetLabel.slice(0, 22)}</text></g>; })}
                <circle cx={W / 2} cy={H / 2} r={10} fill="var(--fill)" /><text x={W / 2} y={H / 2 - 15} textAnchor="middle" className="fill-text text-[12px]">{symbol}</text>
              </svg>
              <details className="text-[13px]"><summary className="cursor-pointer text-accent">All links, {relationships.length}</summary><ul className="mt-1.5 text-muted">{relationships.map((r, i) => <li key={i}>{r.relation.replace(/_/g, ' ').toLowerCase()}: <span className="text-text">{r.targetLabel}</span></li>)}</ul></details>
            </>
          );
        }}
      </Part>
    </Section>
  );
}
