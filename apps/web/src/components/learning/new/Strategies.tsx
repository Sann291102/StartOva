'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Dialog, Field, Section, SegmentedControl, SelectInput, Skeleton, UiLink, buttonClasses } from '@startova/ui';
import { fetchDhanExpiryList } from '@/lib/dhanLiveFeed';
import { useAddress } from '@/lib/hooks/useAddress';
import type { Strategy, StrategyLeg, Tier } from '@/lib/learning/types';
import { formatExpiryLabel } from '@/lib/options/expiry';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { LearningPage, Picture, Tile, grid } from './Parts';

export type StrategyTile = Pick<Strategy, 'id' | 'name' | 'category' | 'tier' | 'summary' | 'legs'>;
export interface ArticleTile { id: string; name: string; tier: Tier; summary: string }

/** In the order they are taught. */
const KINDS: ReadonlyArray<[string, string]> = [['directional', 'One part'], ['vertical-spread', 'Spreads'], ['volatility', 'Volatility'], ['ratio-and-backspread', 'Ratios'], ['time-spread', 'Time'], ['synthetic-and-arbitrage', 'Synthetic']];

/** `/learning/strategies` (board "Learning-Strategies"). The articles come from the content library when the site is built. */
export function Strategies({ strategies, articles }: { strategies: StrategyTile[]; articles: ArticleTile[] }) {
  const [params, set] = useAddress();
  const [draw, setDraw] = useState<StrategyTile | null>(null);
  const kinds = KINDS.filter(([k]) => strategies.some((s) => s.category === k));
  const kind = kinds.some(([k]) => k === params.get('kind')) ? params.get('kind')! : 'all';
  const shown = strategies.filter((s) => kind === 'all' || s.category === kind);
  return (
    <LearningPage at="/learning/strategies">
      {strategies.length === 0 ? <p className="py-6 text-[14px]" data-testid="strategies-empty">No strategy has been published here yet. The <UiLink href="/learning" className="text-accent hover:underline">lessons</UiLink> are all there.</p> : (
        <>
          <p className="pt-3 text-[13px] text-muted">Each one is explained and can be drawn on a live chart. None is a recommendation.</p>
          <Section title="Browse" divider={false} className="py-4" actions={<SegmentedControl label="Kind" value={kind} onChange={(v) => set({ kind: v === 'all' ? null : v }, true)} options={[{ value: 'all', label: 'All' }, ...kinds.map(([value, label]) => ({ value, label }))]} />}>
            <div className={grid}>
              {shown.map((s) => (
                <div key={s.id}>
                  <Tile small href={`/learning/strategy/${s.id}`} name={s.name} picture={<Shape legs={s.legs} name={s.name} />} under={`${s.tier.charAt(0).toUpperCase()}${s.tier.slice(1)}, ${s.legs.length} ${s.legs.length === 1 ? 'part' : 'parts'}`} />
                  <button type="button" aria-label={`Draw it on a chart: ${s.name}`} onClick={() => setDraw(s)} className="relative min-h-[24px] pb-1.5 text-[12px] text-accent hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[44px]">Draw it on a chart</button>
                </div>
              ))}
            </div>
            <p className="text-[12px] text-muted">A picture shows the shape of the result at expiry: price from left to right, higher is better.</p>
          </Section>
        </>
      )}
      {articles.length > 0 && <Section title="How the market is built" className="pb-4"><div className={grid}>{articles.map((a) => <Tile key={a.id} small href={`/learning/strategy/${a.id}`} name={a.name} under={a.summary} />)}</div></Section>}
      {draw && <DrawDialog strategy={draw} onClose={() => setDraw(null)} />}
    </LearningPage>
  );
}

/** The result at expiry of the parts alone, without what they cost: a shape and no figure. Parts of different expiries have no such shape. */
export function Shape({ legs, name, tall }: { legs: readonly StrategyLeg[]; name: string; tall?: boolean }) {
  if (legs.length === 0 || new Set(legs.map((l) => l.expiry)).size > 1) return <Picture name={name} tall={tall} />;
  const far = Math.max(3, ...legs.map((l) => Math.abs(l.strikeOffset) + 3));
  const at = (x: number) => legs.reduce((sum, l) => sum + (l.action === 'BUY' ? 1 : -1) * l.ratio * (l.kind === 'CE' ? Math.max(0, x - l.strikeOffset) : l.kind === 'PE' ? Math.max(0, l.strikeOffset - x) : x - l.strikeOffset), 0);
  const points = Array.from({ length: far * 4 + 1 }, (_, i) => -far + i / 2).map((x) => [x, at(x)] as const);
  const high = Math.max(...points.map((p) => p[1]));
  const low = Math.min(...points.map((p) => p[1]));
  const line = points.map(([x, v]) => `${(12 + ((x + far) / (2 * far)) * 196).toFixed(1)} ${(high === low ? 42 : 14 + ((high - v) / (high - low)) * 56).toFixed(1)}`).join('L');
  return <svg viewBox="0 0 220 84" aria-hidden="true" className="w-full rounded-control bg-hover"><path d="M110 10V74" stroke="var(--border2)" strokeDasharray="3 3" /><path d={`M${line}`} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinejoin="round" /></svg>;
}

/** Where one of them is used: beside its article. */
export function UseIt({ strategy }: { strategy: StrategyTile }) {
  const [open, setOpen] = useState(false);
  const ask = useWorkspaceStore((s) => s.askAssistant);
  return (
    <Section title="Use it" divider={false}>
      <div className="flex flex-col items-start gap-2">
        <Button onClick={() => setOpen(true)}>Draw it on a chart</Button>
        <Button variant="outline" onClick={() => ask(`Explain the ${strategy.name} strategy.`)}>Ask Tara</Button>
        <UiLink href="/learning/strategies" className={buttonClasses({ variant: 'ghost' })}>All strategies</UiLink>
      </div>
      {open && <DrawDialog strategy={strategy} onClose={() => setOpen(false)} />}
    </Section>
  );
}

/** Indices with listed options. Only NIFTY and SENSEX still have weekly contracts. */
const INDICES = [['NIFTY', 'NIFTY 50', true], ['BANKNIFTY', 'NIFTY Bank', false], ['FINNIFTY', 'NIFTY Financial Services', false], ['MIDCPNIFTY', 'NIFTY Midcap Select', false], ['SENSEX', 'BSE Sensex', true]] as const;

/** Board "Strategy-Apply". It opens Trade with the structure drawn; nothing is ordered and nothing is filled in. */
function DrawDialog({ strategy, onClose }: { strategy: StrategyTile; onClose: () => void }) {
  const router = useRouter();
  const [symbol, setSymbol] = useState<string>('NIFTY');
  const [list, setList] = useState<string[] | null>(null);
  const [expiry, setExpiry] = useState('');
  useEffect(() => {
    let gone = false;
    setList(null);
    setExpiry('');
    fetchDhanExpiryList(symbol).then((l) => { if (!gone) { setList(l); setExpiry(l[0] ?? ''); } }).catch(() => { if (!gone) setList([]); });
    return () => { gone = true; };
  }, [symbol]);
  const weekly = INDICES.find(([s]) => s === symbol)![2];
  return (
    <Dialog open title={`Draw ${strategy.name} on a chart`} onClose={onClose} actions={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!expiry} onClick={() => { router.push(`/trade?${new URLSearchParams({ symbol, expiry, strategy: strategy.id })}`); onClose(); }}>Draw it</Button></>}>
      <div className="flex flex-col gap-3.5">
        <Field label="Index">{(c) => <SelectInput {...c} value={symbol} onChange={(e) => setSymbol(e.target.value)}>{INDICES.map(([s, name]) => <option key={s} value={s}>{name}</option>)}</SelectInput>}</Field>
        {list === null ? <Skeleton className="h-[60px] w-full" /> : list.length === 0 ? <p className="text-[13px]" data-testid="expiries-unavailable">The expiry dates cannot be loaded right now, so it cannot be drawn yet.</p> : (
          <Field label="Expiry" hint={weekly ? undefined : `${symbol} has monthly contracts only.`}>{(c) => <SelectInput {...c} value={expiry} onChange={(e) => setExpiry(e.target.value)}>{list.map((x) => <option key={x} value={x}>{formatExpiryLabel(x)}</option>)}</SelectInput>}</Field>
        )}
        <p className="text-[12px] text-muted">It draws the idea with real strikes for learning. It places no order and gives no signal.</p>
      </div>
    </Dialog>
  );
}
