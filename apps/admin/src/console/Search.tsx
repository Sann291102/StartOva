'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { TextInput, cn } from '@startova/ui';
import { admin } from '@/lib/api';
import { useMe } from './Frame';
import { ALL_PLACES } from './nav';
import { date } from './words';

/** Find a customer, a page or an action (board "Search-Admin"). An action opens the page that asks before it acts. */
export function Search({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe();
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<Array<{ id: string; email: string; createdAt: string; plans: Array<{ name: string }> }>>([]);
  const [fault, setFault] = useState(false);
  useEffect(() => { const d = ref.current; if (open && d && !d.open) { setQ(''); d.showModal(); } if (!open && d?.open) d.close(); }, [open]);

  const words = q.trim().toLowerCase();
  const canFind = me.may('people') && words.length >= 2;
  useEffect(() => {
    setPeople([]);
    setFault(false);
    if (!canFind || !open) return;
    let live = true;
    const t = setTimeout(() => { admin.customers({ q: words }).then((r) => live && setPeople(r.customers.slice(0, 6)), () => live && setFault(true)); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [words, canFind, open]);

  const has = (...text: string[]) => words === '' || text.join(' ').toLowerCase().includes(words);
  const pages = ALL_PLACES.filter((p) => me.may(p.right)).flatMap((p) => [{ href: p.href, label: p.label, note: '', also: p.also ?? '' }, ...(p.parts ?? []).filter((x) => x.href !== p.href && (!x.right || me.may(x.right))).map((x) => ({ href: x.href, label: x.label, note: p.label, also: '' }))]).filter((p) => has(p.label, p.also));
  const actions = [
    { href: '/execution?do=halt', label: 'Halt new entries', note: 'Asks first', show: me.may('agents') },
    { href: '/intelligence-access', label: 'Give Intelligence access', note: 'Needs a reason and a date', show: me.may('access') },
    { href: '/messages', label: 'Write an announcement', note: 'Shows who gets it first', show: me.may('messages') },
  ].filter((a) => a.show && has(a.label));

  const go = (href: string) => { onClose(); router.push(href); };
  const move = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const all = Array.from(ref.current?.querySelectorAll<HTMLElement>('[data-hit]') ?? []);
    if (all.length === 0) return;
    e.preventDefault();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'ArrowDown' ? at + 1 : at < 0 ? all.length - 1 : at - 1;
    all[(next + all.length) % all.length]?.focus();
  };
  const group = (title: string, items: ReadonlyArray<{ href: string; label: string; note: ReactNode }>) => items.length > 0 && (
    <section><h2 className="px-3 pb-1 pt-3 text-[12px] font-semibold text-muted">{title}</h2><ul>{items.map((i) => <li key={i.href + i.label}><button type="button" data-hit onClick={() => go(i.href)} className={cn('flex min-h-[44px] w-full items-center justify-between gap-3 rounded-control px-3 text-left hover:bg-hover focus-visible:bg-accent-bg focus-visible:outline-none')}><span className="truncate">{i.label}</span><span className="shrink-0 text-[12px] text-muted">{i.note}</span></button></li>)}</ul></section>
  );
  return (
    <dialog ref={ref} aria-label="Search" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }} onKeyDown={move} className="mt-[10vh] w-[min(calc(100vw-24px),560px)] rounded-[12px] border border-border2 bg-card p-0 text-[14px] text-text shadow-elev3 backdrop:bg-black/50">
      {open && (
        <div className="flex max-h-[70dvh] flex-col">
          <form onSubmit={(e) => { e.preventDefault(); ref.current?.querySelector<HTMLElement>('[data-hit]')?.click(); }} className="border-b border-border p-2.5"><TextInput autoFocus aria-label="Search pages and customers" placeholder={me.may('people') ? 'A page, an action or an email address' : 'A page or an action'} value={q} maxLength={120} onChange={(e) => setQ(e.target.value)} /></form>
          <div className="overflow-auto p-1.5 pb-3">
            {group('Customers', people.map((p) => ({ href: `/people/${p.id}`, label: p.email, note: `${p.plans[0]?.name ?? 'Free'}, since ${date(p.createdAt)}` })))}
            {fault && <p role="status" className="px-3 pt-3 text-[13px] text-amber">Customers cannot be searched right now.</p>}
            {group('Pages', words === '' ? pages.slice(0, 6) : pages)}
            {group('Actions', actions)}
            {words !== '' && !fault && people.length + pages.length + actions.length === 0 && <p role="status" className="px-3 pt-3 text-muted">Nothing has this name.</p>}
          </div>
        </div>
      )}
    </dialog>
  );
}
