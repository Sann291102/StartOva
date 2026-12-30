'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, TextInput, cn } from '@startova/ui';
import { deleteTalk, listTalks, renameTalk, TALK_NAME_MAX, talkLine, type SavedTalk } from '@/lib/assistant/conversations';

/** Typing stops this long before the server is asked. */
const SEARCH_AFTER_MS = 300;

/** The saved conversations: look for one, go on with it, give it another name, or delete it. */
export function History({ current, onOpen, onDeleted }: { current: string | null; onOpen: (id: string) => Promise<boolean>; onDeleted: (id: string) => void }) {
  const [talks, setTalks] = useState<SavedTalk[] | null>(null);
  const [failed, setFailed] = useState('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  /** The newest search. An answer to an earlier one comes too late to be shown. */
  const turn = useRef(0);

  const load = useCallback(async (words: string) => {
    const mine = ++turn.current;
    try {
      const found = await listTalks(words);
      if (turn.current === mine) { setTalks(found); setFailed(''); }
    } catch {
      if (turn.current === mine) setFailed('Your conversations could not be read. Try again.');
    }
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => void load(search), search ? SEARCH_AFTER_MS : 0);
    return () => window.clearTimeout(timer);
  }, [search, load]);

  async function rename() {
    if (!editing) return;
    const { id, name } = editing;
    setEditing(null);
    if (!name.trim() || name.trim() === talks?.find((t) => t.id === id)?.title) return;
    setTalks((all) => all && all.map((t) => (t.id === id ? { ...t, title: name.trim() } : t)));
    try { await renameTalk(id, name); } catch { setFailed('The new name could not be saved.'); void load(search); }
  }
  async function remove(id: string) {
    setAsking(null);
    try {
      await deleteTalk(id);
      setTalks((all) => all && all.filter((t) => t.id !== id));
      onDeleted(id);
    } catch {
      setFailed('It could not be deleted. Try again.');
    }
  }

  const quiet = 'rounded-control px-2 py-1 text-[12px] text-muted hover:bg-hover hover:text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent max-[760px]:min-h-[40px]';
  return (
    <section aria-label="Conversations" className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-border p-3"><TextInput type="search" aria-label="Search conversations" placeholder="Search conversations" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full !bg-bg" /></div>
      <div className="flex-1 overflow-auto p-2" aria-live="polite">
        {failed && <div className="flex items-center gap-2 px-2 py-2 text-amber"><span role="alert">{failed}</span><Button size="sm" variant="outline" onClick={() => void load(search)}>Try again</Button></div>}
        {!talks && !failed && <p className="px-2 py-3 text-muted">Reading your conversations…</p>}
        {talks?.length === 0 && <p className="px-2 py-3 text-muted">{search ? 'No conversation has these words.' : 'No conversation yet. Your questions are kept here.'}</p>}
        <ul className="flex flex-col">
          {talks?.map((t) => {
            const name = t.title || 'Conversation';
            return (
              <li key={t.id} className={cn('group rounded-control px-2 py-1.5 hover:bg-hover', t.id === current && 'bg-hover')}>
                {editing?.id === t.id ? (
                  <form onSubmit={(e) => { e.preventDefault(); void rename(); }} className="flex items-center gap-1.5">
                    <TextInput autoFocus aria-label="Name of the conversation" maxLength={TALK_NAME_MAX} value={editing.name} onChange={(e) => setEditing({ id: t.id, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(null); } }} className="min-w-0 flex-1 !bg-bg" />
                    <Button type="submit" size="sm">Save</Button>
                  </form>
                ) : (
                  <button type="button" onClick={() => void onOpen(t.id).then((ok) => { if (!ok) setFailed('This conversation could not be opened.'); })} aria-current={t.id === current || undefined} className="block w-full rounded-tag text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                    <span className="block truncate text-text">{name}</span>
                    <span className="block truncate text-[12px] text-muted">{talkLine(t)}</span>
                  </button>
                )}
                {asking === t.id ? (
                  <div role="group" aria-label={`Delete ${name}`} className="flex items-center gap-1.5 pt-1 text-[12px]"><span className="flex-1">Delete this conversation?</span><button type="button" className={cn(quiet, 'text-down-text')} onClick={() => void remove(t.id)}>Delete</button><button type="button" className={quiet} onClick={() => setAsking(null)}>Keep</button></div>
                ) : editing?.id !== t.id && (
                  <div className="flex gap-1 opacity-0 focus-within:opacity-100 group-hover:opacity-100 max-[760px]:opacity-100">
                    <button type="button" aria-label={`Rename ${name}`} className={cn(quiet, '-ml-2')} onClick={() => setEditing({ id: t.id, name: t.title ?? '' })}>Rename</button>
                    <button type="button" aria-label={`Delete ${name}`} className={quiet} onClick={() => setAsking(t.id)}>Delete</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
