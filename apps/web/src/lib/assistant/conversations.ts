import { api, getToken } from '../api';
import type { ChatResearchSummary, ChatToolTrace } from './chatClient';

/** The saved conversations with Tara: `services/api/src/ai/conversation`. Always the signed-in person's own. */
export interface SavedTalk {
  id: string;
  title: string | null;
  symbol: string | null;
  timeframe: string | null;
  startedAt: string;
  lastMessageAt: string | null;
  _count: { messages: number };
}

export interface SavedMessage {
  id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  intent?: string | null;
  createdAt?: string;
  provenance?: { toolTraces?: ChatToolTrace[]; research?: { agreement?: ChatResearchSummary['agreement']; contradictions?: unknown[]; missingSources?: unknown[] } | null } | null;
}

export const TALK_NAME_MAX = 80;
const PAGE = 40;

export const listTalks = (search = ''): Promise<SavedTalk[]> => api(`/ai/conversations?take=${PAGE}${search.trim() ? `&q=${encodeURIComponent(search.trim().slice(0, 80))}` : ''}`) as Promise<SavedTalk[]>;
export const openTalk = async (id: string): Promise<SavedMessage[]> => ((await api(`/ai/conversations/${id}/messages`)) as { messages?: SavedMessage[] }).messages ?? [];
export const renameTalk = (id: string, title: string) => api(`/ai/conversations/${id}`, { method: 'PATCH', body: JSON.stringify({ title: title.trim().slice(0, TALK_NAME_MAX) }) });
export const deleteTalk = (id: string) => api(`/ai/conversations/${id}`, { method: 'DELETE' });

export interface LocalTurn { text: string; reply: string; intent: 'command' | 'quote' | 'analysis' | 'refusal'; symbol?: string; timeframe?: string }
/** Where a turn goes: on in a thread, or into a new one. */
export interface Thread { conversationId?: string; fresh?: boolean }

/** Keep a turn the page answered by itself. Null when nobody is signed in or the server is away: the talk goes on. */
export async function keepTurn(turn: LocalTurn, thread: Thread): Promise<string | null> {
  if (!getToken()) return null;
  try {
    const kept = (await api('/ai/conversations/turns', { method: 'POST', body: JSON.stringify({ ...turn, text: turn.text.slice(0, 1000), reply: turn.reply.slice(0, 6000), ...thread }) })) as { conversationId?: string } | null;
    return kept?.conversationId ?? null;
  } catch {
    return null;
  }
}

/** "NIFTY · 15m", and when it was last gone on with. */
export function talkLine(t: SavedTalk, now = new Date()): string {
  const at = new Date(t.lastMessageAt ?? t.startedAt), day = (d: Date) => d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
  const when = day(at) === day(now) ? at.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }) : day(at);
  return [t.symbol, t.symbol && t.timeframe, when, `${t._count.messages} message${t._count.messages === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
}
