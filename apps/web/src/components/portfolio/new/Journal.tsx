'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Field, Section, Skeleton, Unavailable } from '@startova/ui';
import { api } from '@/lib/api';

interface Entry { id: string; content: string; mood: string | null; tags: string[]; createdAt: string }
const MOODS = ['focused', 'calm', 'confident', 'anxious', 'frustrated', 'tired'] as const;
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/** Paper journal: notes about the person's own simulated trading. Not advice. */
export function Journal() {
  const client = useQueryClient();
  const list = useQuery({ queryKey: ['journal'], queryFn: () => api('/journal?limit=50') as Promise<Entry[]> });
  const [content, setContent] = useState('');
  const [mood, setMood] = useState('');
  const save = useMutation({
    mutationFn: () => api('/journal', { method: 'POST', body: JSON.stringify({ content, ...(mood ? { mood } : {}) }) }),
    onSuccess: () => { setContent(''); setMood(''); void client.invalidateQueries({ queryKey: ['journal'] }); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/journal/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['journal'] }),
  });

  return (
    <div className="flex flex-col gap-6 pt-4">
      <Section title="Write a note" divider={false}>
        <p className="pb-3 text-[13px] text-muted">About your own paper trades. Nothing here is a recommendation.</p>
        <form className="flex flex-col items-start gap-2.5" onSubmit={(e) => { e.preventDefault(); if (content.trim() && !save.isPending) save.mutate(); }}>
          <Field label="Note">{(c) => <textarea {...c} value={content} onChange={(e) => setContent(e.target.value)} maxLength={4000} rows={4} className="w-full rounded-control border border-border2 bg-card px-3 py-2 text-[14px]" />}</Field>
          <Field label="Mood, if you want">
            {(c) => (
              <select {...c} value={mood} onChange={(e) => setMood(e.target.value)} className="min-h-[36px] rounded-control border border-border2 bg-card px-2">
                <option value="">None</option>
                {MOODS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            )}
          </Field>
          <Button type="submit" disabled={!content.trim() || save.isPending}>{save.isPending ? 'Saving…' : 'Save note'}</Button>
          {save.isError && <p role="alert" className="text-down-text">The note could not be saved. Try again.</p>}
        </form>
      </Section>
      <Section title="Earlier notes">
        {list.isError ? <Unavailable reason="Your journal cannot be loaded right now." onRetry={() => void list.refetch()} busy={list.isFetching} />
          : !list.data ? <Skeleton className="h-[160px] w-full" />
            : list.data.length === 0 ? <p className="text-[14px] text-muted">No notes yet. The first one stays on this account until you delete it.</p>
              : <ul>{list.data.map((e) => (
                <li key={e.id} className="border-b border-border py-3">
                  <p className="text-[12px] text-muted">{when(e.createdAt)}{e.mood ? ` · ${e.mood}` : ''}</p>
                  <p className="whitespace-pre-wrap pt-1">{e.content}</p>
                  <Button variant="outline" size="sm" className="mt-2" disabled={remove.isPending} onClick={() => remove.mutate(e.id)}>Delete</Button>
                </li>
              ))}</ul>}
      </Section>
    </div>
  );
}
