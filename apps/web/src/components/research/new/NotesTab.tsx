'use client';

import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, ConfirmAction, Field, Section, SelectInput, Skeleton, TextInput, UiLink, Unavailable } from '@startova/ui';
import { fetchAnalystResearch } from '@/lib/research/api';
import { asOfDate } from '@/lib/research/format';
import type { SavedResearchEntry, SavedResearchKind } from '@/lib/research/storage';
import { CompanyNews, Headlines } from './CompanyNews';
import { Part } from './Part';
import { useKeepResearch, useKept } from './useKept';

export const KINDS: Record<SavedResearchKind, string> = { note: 'Note', brief: 'Brief', thesis: 'Thesis', finding: 'Finding', 'ai-summary': 'AI summary' };

/** Board "Research-Notes". */
export function NotesTab({ symbol }: { symbol: string }) {
  const analyst = useQuery({ queryKey: ['research', 'analyst', symbol], queryFn: () => fetchAnalystResearch(symbol), staleTime: 5 * 60_000, retry: 1 });
  return (
    <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-8 max-[1000px]:grid-cols-1">
      <div>
        <CompanyNews symbol={symbol} lines={20} />
        <Section title="Analyst headlines" className="mt-5" data-testid="analyst-headlines">
          <Part query={analyst} what="The headlines">{(d) => (d.items.length ? <Headlines label="Analyst headlines" items={d.items.map((i) => ({ ...i, id: i.articleId }))} /> : <p className="text-[13px] text-muted">No headline about a broker’s view right now.</p>)}</Part>
          <p className="pt-2 text-[12px] text-muted">Headlines only. StartOva has no ratings or targets feed and shows none.</p>
        </Section>
      </div>
      <Kept symbol={symbol} />
    </div>
  );
}

function Kept({ symbol }: { symbol: string }) {
  const kept = useKept();
  const { keep, drop, status } = useKeepResearch();
  const [kind, setKind] = useState<SavedResearchKind>('note');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [asked, setAsked] = useState<SavedResearchEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const mine = (kept.data?.saved ?? []).filter((s) => s.symbol === symbol).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    setBusy(true);
    if (await keep({ symbol, kind, title: title.trim(), body: body.trim() })) { setTitle(''); setBody(''); }
    setBusy(false);
  }
  return (
    <div>
      <Section title="Saved research" divider={false}>
        <form onSubmit={save} className="flex flex-col items-start gap-3">
          <Field label="Kind" className="w-full">{(p) => <SelectInput {...p} value={kind} onChange={(e) => setKind(e.target.value as SavedResearchKind)}>{(['note', 'brief', 'thesis', 'finding'] as const).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</SelectInput>}</Field>
          <Field label="Title" className="w-full">{(p) => <TextInput {...p} value={title} maxLength={120} placeholder="What is this about?" onChange={(e) => setTitle(e.target.value)} />}</Field>
          <Field label="Text" className="w-full">{(p) => <textarea {...p} value={body} maxLength={2000} rows={4} placeholder="Write your note" onChange={(e) => setBody(e.target.value)} className="w-full rounded-control border border-border2 bg-card px-2.5 py-2 text-[14px] text-text placeholder:text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" />}</Field>
          <span className="flex items-center gap-3"><Button type="submit" disabled={busy || !title.trim() || !body.trim()}>{busy ? 'Saving…' : 'Save'}</Button><span role="status" className="text-[12px] text-muted">{status}</span></span>
        </form>
      </Section>
      <Section title={`Saved for ${symbol}`} className="mt-5">
        {kept.isPending ? <Skeleton className="h-10 w-full" /> : kept.isError && !kept.data ? <Unavailable reason="What you saved cannot be loaded right now." onRetry={() => void kept.refetch()} busy={kept.isFetching} /> : mine.length === 0 ? <p className="text-[13px] text-muted">Nothing yet.</p> : (
          <ul>
            {mine.map((s) => (
              <li key={s.id} className="border-b border-border py-1.5 text-[13px]">
                <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate"><b>{KINDS[s.kind]}</b> {s.title}</span><button type="button" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)} className="min-h-[26px] text-[12px] text-accent hover:underline">{open === s.id ? 'Close' : 'Open'}</button></div>
                {open === s.id && <div className="flex flex-col items-start gap-2 py-2"><p className="whitespace-pre-wrap">{s.body}</p><span className="text-[12px] text-muted">{asOfDate(s.createdAt)}</span><Button variant="danger" size="sm" onClick={() => setAsked(s)}>Delete</Button></div>}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Recent history" className="mt-5">
        {kept.data?.history.length ? <p className="flex flex-wrap gap-x-3 gap-y-1 text-[13px]">{Array.from(new Set(kept.data.history.map((h) => h.symbol))).slice(0, 10).map((s) => <UiLink key={s} href={`/research?symbol=${encodeURIComponent(s)}`} className="text-accent hover:underline">{s}</UiLink>)}</p> : <p className="text-[13px] text-muted">Nothing yet.</p>}
      </Section>
      <ConfirmAction open={asked !== null} title={`Delete “${asked?.title ?? ''}”?`} effect="It cannot be brought back." action="Delete" stay="Keep it" busy={busy} onClose={() => setAsked(null)} onConfirm={() => { if (!asked) return; setBusy(true); void drop(asked.id).then(() => { setBusy(false); setAsked(null); }); }} />
    </div>
  );
}
