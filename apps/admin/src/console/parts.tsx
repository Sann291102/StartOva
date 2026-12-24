'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { ConfirmAction, PageHeader, SegmentedControl, Skeleton, Toast, UiLink, Unavailable, cn } from '@startova/ui';

export interface Read<T> { data: T | null; error: string | null; busy: boolean; refresh: () => void }

/**
 * Read something, and read it again every `every` milliseconds while the page is
 * looked at. What was read stays on the screen when a later read fails, and
 * `error` says so; an answer to an older question is never shown.
 */
export function useRead<T>(load: (() => Promise<T>) | null, key: string, every = 15_000): Read<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: string | null }>({ key, data: null, error: null });
  const [busy, setBusy] = useState(load !== null);
  const [again, setAgain] = useState(0);
  const job = useRef(load);
  job.current = load;
  const off = load === null;
  useEffect(() => {
    if (off) return;
    let live = true;
    const run = async () => {
      if (!job.current) return;
      setBusy(true);
      try {
        const data = await job.current();
        if (live) setState({ key, data, error: null });
      } catch (e) {
        if (live) setState((s) => ({ key, data: s.key === key ? s.data : null, error: e instanceof Error ? e.message : 'It could not be read.' }));
      } finally {
        if (live) setBusy(false);
      }
    };
    void run();
    const tick = setInterval(() => { if (!document.hidden) void run(); }, every);
    const back = () => { if (!document.hidden) void run(); };
    document.addEventListener('visibilitychange', back);
    return () => { live = false; clearInterval(tick); document.removeEventListener('visibilitychange', back); };
  }, [key, every, again, off]);
  const mine = state.key === key;
  return { data: mine ? state.data : null, error: mine ? state.error : null, busy, refresh: useCallback(() => setAgain((n) => n + 1), []) };
}

/** What stands in place of something that is not there yet, or cannot be read. */
export function Wait<T>({ read, what, height = 'h-[120px]', children }: { read: Read<T>; what: string; height?: string; children: (data: T) => ReactNode }) {
  if (read.data === null) return read.error ? <Unavailable reason={`${what} cannot be read right now.`} detail={read.error} onRetry={read.refresh} busy={read.busy} /> : <Skeleton className={cn('w-full', height)} />;
  return (
    <>
      {read.error && <p role="status" className="pb-2 text-[12px] text-amber">This is what was read before. The last try failed: {read.error}</p>}
      {children(read.data)}
    </>
  );
}

export function Page({ title, context, actions, children, id }: { title: ReactNode; context?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return <div data-testid={id} className="px-5 pb-10 text-[14px] text-text max-[760px]:px-4 max-[760px]:pb-6"><PageHeader title={title} context={context} actions={actions} />{children}</div>;
}
/** The wide column and the narrow one beside it. */
export const Columns = ({ children, side }: { children: ReactNode; side: ReactNode }) => <div className="grid items-start gap-x-8 gap-y-6 min-[1000px]:grid-cols-[minmax(0,1fr)_330px]"><div className="flex min-w-0 flex-col gap-6">{children}</div><div className="flex min-w-0 flex-col gap-6">{side}</div></div>;
export const To = ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => <UiLink href={href} className={cn('text-[12px] text-accent hover:underline', className)}>{children}</UiLink>;

export type Tone = 'good' | 'wait' | 'bad' | 'none';
/** The dot of a state. A ring means nothing was measured. The word beside it always says the same. */
export function Orb({ tone, beat, className }: { tone: Tone; beat?: boolean; className?: string }) {
  return <span aria-hidden="true" className={cn('inline-block h-[9px] w-[9px] shrink-0 rounded-full', { good: 'bg-up', wait: 'bg-amber', bad: 'bg-down', none: 'border border-dashed border-muted' }[tone], beat && 'console-beat', className)} />;
}
export const State = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={cn('inline-flex items-center gap-2', { good: 'text-up-text', wait: 'text-amber', bad: 'text-down-text', none: 'text-muted' }[tone])}><Orb tone={tone} />{children}</span>;

/** One figure with its name, and a line under it. */
export function Tile({ label, value, note, href, tone, children }: { label: ReactNode; value: ReactNode; note?: ReactNode; href?: string; tone?: Tone; children?: ReactNode }) {
  const missing = value === null || value === undefined;
  const inside = (
    <>
      <span className="block text-[12px] text-muted">{label}</span>
      <b className={cn('block truncate leading-[34px]', missing ? 'text-[16px]' : 'text-[24px]', missing ? 'text-muted' : tone === 'bad' ? 'text-down-text' : 'text-text')}>{missing ? 'Not measured' : value}</b>
      <span className="block min-h-[18px] text-[12px] text-muted">{note}</span>
      {children}
    </>
  );
  const box = cn('block min-w-0 rounded-[14px] border bg-card px-4 py-3.5', tone === 'bad' ? 'border-down' : 'border-border');
  return href ? <UiLink href={href} className={cn(box, 'hover:border-accent')}>{inside}</UiLink> : <div className={box}>{inside}</div>;
}
export const Tiles = ({ children, label }: { children: ReactNode; label: string }) => <section aria-label={label} className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(160px,100%),1fr))]">{children}</section>;

/** Figures side by side between two lines, as on the flat pages. */
export function Figures({ label, items, id }: { label: string; items: ReadonlyArray<{ label: string; value: ReactNode; note?: ReactNode; tone?: Tone }>; id?: string }) {
  return (
    <dl aria-label={label} data-testid={id} className="grid border-b border-border pb-3 [grid-template-columns:repeat(auto-fit,minmax(min(150px,50%),1fr))]">
      {items.map((i) => (
        <div key={i.label} className="min-w-0 py-1 pr-4">
          <dt className="text-[12px] text-muted">{i.label}</dt>
          <dd className={cn('truncate text-[20px] font-bold leading-7 tabular-nums', i.value == null ? 'text-muted' : i.tone === 'bad' ? 'text-down-text' : i.tone === 'wait' ? 'text-amber' : i.tone === 'good' ? 'text-up-text' : 'text-text')}>{i.value ?? 'Not measured'}</dd>
          {i.note != null && <dd className="text-[12px] text-muted">{i.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

/** A choice that lives in the address, so that a page can be sent to somebody as it is seen. */
export function useAddress(name: string, first: string): [string, (value: string) => void] {
  const params = useSearchParams();
  const path = usePathname();
  const router = useRouter();
  const set = useCallback((value: string) => {
    const next = new URLSearchParams(window.location.search);
    if (value === first) next.delete(name); else next.set(name, value);
    router.replace(next.size > 0 ? `${path}?${next}` : path, { scroll: false });
  }, [name, first, path, router]);
  return [params.get(name) ?? first, set];
}

const HOURS = [{ value: '1', label: '1h' }, { value: '6', label: '6h' }, { value: '24', label: '24h' }, { value: '168', label: '7d' }];
/** How far back a page looks. */
export function useWindow(options: ReadonlyArray<{ value: string; label: string }> = HOURS, first = '24', label = 'Time window') {
  const [asked, set] = useAddress('window', first);
  const value = options.some((o) => o.value === asked) ? asked : first;
  return { value: Number(value), text: options.find((o) => o.value === value)!.label, picker: <SegmentedControl label={label} options={options} value={value} onChange={set} /> };
}
export const DAYS = (list: readonly number[]) => list.map((d) => ({ value: String(d), label: `${d}d` }));

/** Answered and failed, side by side in time. The table of the same numbers is there for who cannot see it. */
export function Bars({ rows, label }: { rows: ReadonlyArray<{ at: string; name: string; good: number; bad: number }>; label: string }) {
  if (rows.length === 0) return <p className="text-[13px] text-muted">Nothing in this window.</p>;
  const top = Math.max(1, ...rows.map((r) => r.good + r.bad));
  return (
    <figure>
      <div aria-hidden="true" className="flex h-[150px] items-end gap-[3px]">
        {rows.map((r, i) => (
          <span key={r.at} title={`${r.name}: ${r.good} answered, ${r.bad} failed`} className="flex min-w-0 flex-1 flex-col justify-end gap-0.5">
            {r.bad > 0 && <span className="min-h-[3px] rounded-t-[2px] bg-down" style={{ height: `${(r.bad / top) * 144}px` }} />}
            <span className={cn('rounded-t-[2px] bg-fill', i < rows.length - 1 && 'opacity-70')} style={{ height: `${(r.good / top) * 144}px` }} />
          </span>
        ))}
      </div>
      <figcaption className="flex justify-between pt-1.5 text-[12px] text-muted"><span>{rows[0]!.name}</span><span>Purple: answered. Red: failed.</span><span>{rows[rows.length - 1]!.name}</span></figcaption>
      <table className="sr-only"><caption>{label}</caption><thead><tr><th>Time</th><th>Answered</th><th>Failed</th></tr></thead><tbody>{rows.map((r) => <tr key={r.at}><td>{r.name}</td><td>{r.good}</td><td>{r.bad}</td></tr>)}</tbody></table>
    </figure>
  );
}

export interface Ask {
  title: string;
  effect: ReactNode;
  action: string;
  stay?: string;
  danger?: boolean;
  /** Asks for the words that go into the record. The server refuses without them. */
  reason?: string;
  /** For what cannot be taken back. */
  type?: string;
  run: (reason: string) => Promise<unknown>;
  /** Added to an error: what may have happened all the same. */
  after?: string;
  /** What is said when it is done. */
  done: string | ((answer: unknown) => string);
}
/** The one way anything is changed in the console: say what happens, ask, do it once, say how it ended. */
export function useAsk(after?: () => void) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const running = useRef(false);
  const go = async (a: Ask, reason: string) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const answer = await a.run(reason);
      setSaid(typeof a.done === 'string' ? a.done : a.done(answer));
      setAsk(null);
      after?.();
    } catch (e) {
      setError(`${e instanceof Error ? e.message : 'It did not work.'}${a.after ? ` ${a.after}` : ''}`);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const window = (
    <>
      <ConfirmAction open={ask !== null} title={ask?.title ?? ''} effect={ask?.effect ?? ''} action={ask?.action ?? ''} stay={ask?.stay ?? 'Go back'} danger={ask?.danger ?? true} reason={ask?.reason ? { label: 'Reason', placeholder: ask.reason } : undefined} typeToConfirm={ask?.type} busy={busy} error={error} onClose={() => { setAsk(null); setError(null); }} onConfirm={(reason) => { if (ask) void go(ask, reason); }} />
      {said && <Toast message={said} onClose={() => setSaid(null)} />}
    </>
  );
  return { ask: (a: Ask) => { setError(null); setSaid(null); setAsk(a); }, say: setSaid, busy, window };
}

/** Numbers as a file. A cell that a table program would run as a formula is made plain text. */
export function saveCsv(name: string, head: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | null>>): void {
  const cell = (v: string | number | null) => { const s = v == null ? '' : String(v); return `"${(/^[=+\-@\t\r]/.test(s) && typeof v !== 'number' ? `'${s}` : s).replace(/"/g, '""')}"`; };
  const url = URL.createObjectURL(new Blob(['\uFEFF', [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
