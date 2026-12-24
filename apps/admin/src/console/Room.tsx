'use client';

import type { ReactNode } from 'react';
import { cn } from '@startova/ui';
import { admin } from '@/lib/api';
import { Orb, useRead, type Tone } from './parts';
import { count, long } from './words';

/** Something counts as happening now when it happened within this time. */
export const NOW_MS = 15 * 60_000;
export const isNow = (at: string | null | undefined) => at != null && Date.now() - new Date(at).getTime() < NOW_MS;

/** What the line under the head and the live pages share, read once per page. */
export function useNow() {
  const distribution = useRead(admin.connections.distribution, 'distribution', 10_000);
  const registry = useRead(admin.registry.snapshot, 'registry', 15_000);
  const control = useRead(admin.execution.control, 'control', 10_000);
  const session = useRead(admin.session.status, 'session', 30_000);
  const processes = registry.data?.processes ?? null;
  const known = processes?.filter((p) => p.status === 'up' || p.status === 'down') ?? [];
  const report = distribution.data?.bridge?.reported ?? null;
  return { distribution, registry, control, session, processes, known, up: known.filter((p) => p.status === 'up').length, down: known.filter((p) => p.status === 'down'), ticks: report?.ticksLastMinute ?? null, report };
}
export type Now = ReturnType<typeof useNow>;

/** The line of the live pages: what beats, what is down, whether agents may enter. */
export function LiveLine({ now }: { now: Now }) {
  const halted = now.control.data?.entriesHalted;
  const market = now.session.data?.indianSession;
  return (
    <div role="status" aria-label="Right now" className="-mx-5 flex flex-wrap items-center gap-x-6 gap-y-1 border-b border-border bg-accent-bg px-5 py-2 text-[12px] max-[760px]:-mx-4 max-[760px]:px-4">
      <span className="flex items-center gap-2"><Orb tone={now.ticks == null ? 'none' : now.ticks > 0 ? 'good' : 'wait'} beat={!!now.ticks} /><b className="font-semibold tabular-nums">{now.ticks == null ? 'Prices not measured' : `${count(now.ticks)} prices a minute`}</b></span>
      <span className="flex items-center gap-2"><Orb tone={!now.processes ? 'none' : now.down.length === 0 && now.known.length > 0 ? 'good' : now.known.length === 0 ? 'none' : 'wait'} />{!now.processes ? 'Services not measured' : `${now.up} of ${now.known.length} services up`}</span>
      {now.down.map((p) => <span key={p.id} className="flex items-center gap-2 text-down-text"><Orb tone="bad" />{p.name ?? p.id} is not answering</span>)}
      <span className="flex items-center gap-2"><Orb tone={halted === undefined ? 'none' : halted ? 'bad' : 'good'} />{halted === undefined ? 'New paper entries: not known' : halted ? 'New paper entries halted' : 'New paper entries allowed'}</span>
      <span className="ml-auto text-muted">{market?.reason.replace(/^[A-Z_]+\s+[—-]\s+/, '') ?? ''}</span>
    </div>
  );
}

export interface RoomNode { id: string; x: number; y: number; title: string; sub: string; tone: Tone; onSelect?: () => void }
export interface RoomLine { from: string; to: string; live: boolean; bad?: boolean; label?: string }

const W = 168; const H = 58;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const EDGE: Record<Tone, string> = { good: 'var(--green)', wait: 'var(--amber)', bad: 'var(--red)', none: 'var(--border2)' };

/**
 * A picture of who hands what to whom. A line moves only when something really
 * passed in the last 15 minutes; a dashed part has no measurement. The same facts
 * stand in the list below it, for a reader that cannot see it.
 */
export function Room({ label, hub, nodes, lines, note, height = 470 }: { label: string; hub: { title: string; sub: string; live: boolean }; nodes: readonly RoomNode[]; lines: readonly RoomLine[]; note?: ReactNode; height?: number }) {
  const cx = 480; const cy = height / 2 - 6; const r = 66;
  const at = (id: string) => (id === 'hub' ? { x: cx, y: cy } : nodes.find((n) => n.id === id));
  const path = (from: { x: number; y: number }, to: { x: number; y: number }) => { const mid = (from.x + to.x) / 2; return `M${from.x} ${from.y}C${mid} ${from.y} ${mid} ${to.y} ${to.x} ${to.y}`; };
  return (
    <figure className="min-w-0">
      <div className="overflow-x-auto">
        <svg viewBox={`0 0 960 ${height}`} role="img" aria-label={label} className="console-floor block h-auto w-full min-w-[720px]" data-testid="room">
          {lines.map((l) => { const a = at(l.from); const b = at(l.to); return a && b && <path key={`${l.from}>${l.to}`} data-line={`${l.from}>${l.to}`} data-live={l.live} d={path(a, b)} fill="none" stroke={l.bad ? 'var(--red)' : l.live ? 'var(--green)' : 'var(--border2)'} strokeWidth={l.live ? 2.2 : 1.4} strokeDasharray={l.live ? undefined : '4 5'} className={l.live ? 'console-flow' : undefined}>{l.label && <title>{l.label}</title>}</path>; })}
          <circle cx={cx} cy={cy} r={r + 38} fill="none" stroke="var(--accent)" strokeWidth={2} strokeDasharray="1 11" strokeLinecap="round" opacity={0.8} />
          <circle cx={cx} cy={cy} r={r + 20} fill="none" stroke="var(--accent)" strokeWidth={1.2} strokeDasharray="70 60" opacity={0.7} />
          <circle cx={cx} cy={cy} r={r} fill="var(--fill)" stroke="var(--accent)" />
          <text x={cx} y={cy - 2} textAnchor="middle" fill="var(--on-fill)" fontSize="15" fontWeight="700">{cut(hub.title, 17)}</text>
          <text x={cx} y={cy + 18} textAnchor="middle" fill="var(--on-fill)" fontSize="12">{cut(hub.sub, 20)}</text>
          {nodes.map((n) => (
            <g key={n.id} data-node={n.id} data-tone={n.tone} transform={`translate(${n.x - W / 2} ${n.y - H / 2})`} onClick={n.onSelect} className={cn(n.onSelect && 'cursor-pointer')}>
              <title>{`${n.title}: ${n.sub}`}</title>
              <rect width={W} height={H} rx={12} fill="var(--card)" stroke={EDGE[n.tone]} strokeWidth={1.4} strokeDasharray={n.tone === 'none' ? '5 4' : undefined} />
              <circle cx={18} cy={22} r={5} fill={n.tone === 'none' ? 'none' : EDGE[n.tone]} stroke={n.tone === 'none' ? 'var(--muted)' : 'none'} />
              <text x={32} y={26} fill="var(--text)" fontSize="13.5" fontWeight="600">{cut(n.title, 17)}</text>
              <text x={32} y={44} fill={n.tone === 'bad' ? 'var(--down-text)' : n.tone === 'good' ? 'var(--up-text)' : 'var(--muted)'} fontSize="12">{cut(n.sub, 21)}</text>
            </g>
          ))}
        </svg>
      </div>
      <figcaption className="pt-1 text-[12px] text-muted">{note ?? `Green moves because something passed through in the last ${long(NOW_MS)}. Dashed has no measurement, so it stays still.`}</figcaption>
      <ul className="sr-only">{nodes.map((n) => <li key={n.id}>{n.title}: {n.sub}</li>)}</ul>
    </figure>
  );
}
