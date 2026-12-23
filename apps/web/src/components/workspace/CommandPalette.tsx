'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Tag, cn } from '@startova/ui';
import { useWorkspaceStore } from '@/lib/store/workspaceStore';
import { runSearch } from '@/lib/search/providers';
import type { SearchContext, SearchResult } from '@/lib/search/types';
import { SearchIcon } from '../shell/icons';

/**
 * Search (board "Command-Palette"): stocks, pages, lessons and commands in one
 * window, from Ctrl K or the field in the head. The browser's own modal window
 * keeps the keyboard inside and gives the focus back.
 */
export function CommandPalette() {
  const open = useWorkspaceStore((s) => s.commandPaletteOpen);
  const setOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = box.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={box}
      aria-label="Search"
      onCancel={(e) => { e.preventDefault(); setOpen(false); }}
      onClick={(e) => { if (e.target === box.current) setOpen(false); }}
      className="mx-auto mb-auto mt-[min(123px,12vh)] w-[min(680px,calc(100vw-24px))] overflow-hidden rounded-[12px] border border-border2 bg-card p-0 text-[14px] text-text shadow-elev3 backdrop:bg-black/60 max-[760px]:mt-3"
    >
      {open && <SearchWindow close={() => setOpen(false)} />}
    </dialog>
  );
}

function SearchWindow({ close }: { close: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const ctx: SearchContext = useMemo(() => {
    const s = useWorkspaceStore.getState();
    return {
      navigate: (href) => router.push(href),
      setSelectedSymbol: s.setSelectedSymbol,
      setTheme: s.setTheme,
      toggleSidebar: s.toggleSidebar,
      openNotifications: () => s.setNotificationCenterOpen(true),
      openShortcutsHelp: () => s.setShortcutsHelpOpen(true),
      resetLayout: () => s.applyLayout(s.activeTab().activeLayoutId),
      newWorkspaceTab: () => { s.addWorkspaceTab(); },
      askAssistant: (question) => s.askAssistant(question),
    };
  }, [router]);
  const groups = useMemo(() => runSearch(query, ctx), [query, ctx]);
  const flat = useMemo(() => groups.flatMap((g) => g.results), [groups]);

  function run(result: SearchResult | undefined, newTab = false) {
    if (!result) return;
    if (newTab && result.href) window.open(result.href, '_blank', 'noopener');
    else result.action();
    close();
  }
  function onKeyDown(e: React.KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && flat.length) {
      e.preventDefault();
      const next = (at + step + flat.length) % flat.length;
      setAt(next);
      list.current?.querySelector(`#result-${next}`)?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(flat[at], e.ctrlKey || e.metaKey);
    }
  }

  let index = -1;
  return (
    <div onKeyDown={onKeyDown} className="flex max-h-[min(640px,82dvh)] flex-col">
      <div className="flex items-center gap-3 border-b border-border px-4 py-3.5">
        <SearchIcon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="search-results"
          aria-activedescendant={flat[at] ? `result-${at}` : undefined}
          aria-label="Search stocks, pages, lessons and commands"
          autoComplete="off"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setAt(0); }}
          placeholder="Search stocks, pages, lessons, commands"
          className="min-w-0 flex-1 bg-transparent text-[17px] text-text outline-none placeholder:text-[15px] placeholder:text-muted"
        />
        <button type="button" onClick={close} aria-label="Close search" className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"><Tag>Esc</Tag></button>
      </div>
      <div ref={list} id="search-results" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {groups.map(({ provider, results }) => (
          <div key={provider.id} role="group" aria-label={provider.label}>
            <p aria-hidden="true" className="px-4 pb-1 pt-2 text-[12px] font-semibold text-muted">{provider.label}</p>
            {results.map((r) => {
              index += 1;
              const i = index;
              return (
                <div key={r.id} id={`result-${i}`} role="option" aria-selected={i === at} onMouseMove={() => i !== at && setAt(i)} onClick={(e) => run(r, e.ctrlKey || e.metaKey)} className={cn('flex min-h-[40px] cursor-pointer items-center gap-3 px-4 max-[760px]:min-h-[44px]', i === at && 'bg-accent-bg')}>
                  <b className="shrink-0 font-semibold">{r.title}</b>
                  {r.subtitle && <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{r.subtitle}</span>}
                  {i === at && <Tag className="ml-auto max-[760px]:hidden">Enter</Tag>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <p className="border-t border-border px-4 py-2.5 text-[12px] text-muted max-[760px]:hidden">Up and down to move, Enter to open, Ctrl Enter for a new tab</p>
      <span role="status" className="sr-only">{query && `${flat.length} results`}</span>
    </div>
  );
}
