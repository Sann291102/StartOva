import { API_URL, api, getToken, refreshSessionToken } from '../api';
import { EXPLAIN_RE } from './concepts';

export interface SseEvent {
  event: string;
  data: unknown;
}

export interface ChatPageContext {
  route?: string;
  symbol?: string;
  timeframe?: string;
  panel?: string;
  indicators?: string[];
}

export interface ChatToolTrace {
  tool: string;
  status: string;
  source: string;
  freshness: string;
  durationMs: number;
  asOf: string | null;
}

export interface ChatResearchSummary {
  agreement: 'High agreement' | 'Mixed evidence' | 'Insufficient data';
  contradictions: number;
  missingSources: number;
}

export interface ChatMeta {
  conversationId: string;
  intent: string;
  specialist: string;
  degraded: boolean;
  disclaimer: boolean;
  toolTraces?: ChatToolTrace[];
  research?: ChatResearchSummary | null;
}

export interface ChatDone {
  reply: string;
  conversationId: string;
  intent: string;
  specialist: string;
  degraded?: boolean;
  disclaimer?: boolean;
  toolTraces?: ChatToolTrace[];
  research?: ChatResearchSummary | null;
}

/** The day's AI allowance is spent (`429 ai_quota_exhausted`). */
export interface AiQuotaExhausted {
  metric: 'requests' | 'tokens';
  limit: number;
  used: number;
  /** ISO instant the allowance resets: the next midnight, India time. */
  resetsAt: string;
}

export type ChatStreamResult =
  | { status: 'ok'; done: ChatDone }
  | { status: 'unauthenticated' }
  | { status: 'rate-limited' }
  | { status: 'quota-exhausted'; quota: AiQuotaExhausted }
  | { status: 'unavailable' };

/** Read a server body as the AI-allowance refusal, or null if it is anything else. */
export function asQuotaExhausted(body: unknown): AiQuotaExhausted | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.code !== 'ai_quota_exhausted') return null;
  const metric = b.metric === 'tokens' ? 'tokens' : 'requests';
  const limit = typeof b.limit === 'number' ? b.limit : NaN;
  const used = typeof b.used === 'number' ? b.used : NaN;
  const resetsAt = typeof b.resetsAt === 'string' ? b.resetsAt : '';
  if (!Number.isFinite(limit) || !Number.isFinite(used) || !resetsAt) return null;
  return { metric, limit, used, resetsAt };
}

/** The reset time in India time, e.g. "12:00 am IST". */
export function formatResetIst(resetsAt: string): string {
  const d = new Date(resetsAt);
  if (Number.isNaN(d.getTime())) return 'midnight IST';
  return `${d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST`;
}

/** What Tara says when the day's allowance is spent. Numbers come from the server. */
export function quotaExhaustedMessage(q: AiQuotaExhausted): string {
  const what =
    q.metric === 'requests'
      ? `all ${q.limit} of today's AI questions`
      : `today's AI allowance of ${q.limit.toLocaleString('en-IN')} tokens`;
  return `You've used ${what}. It resets at ${formatResetIst(q.resetsAt)}. Navigation, charts and everything that doesn't need the AI model still work.`;
}

/**
 * Decide whether an unmatched / analysis utterance should go directly to
 * Tara's conversational backend (`POST /ai/chat`) instead of the workspace
 * navigation planner (`POST /assistant/interpret`).
 *
 * Educational and analytical questions must never be handed to the navigation
 * planner first, because a planner's failure mode is turning "what is FVG?"
 * into "✓ Open Research".
 */
export function shouldPreferChat(text: string, intent: string): boolean {
  if (intent !== 'analysis') return false;
  if (EXPLAIN_RE.test(text)) return true;
  if (text.includes('?')) return true;
  if (/\b(compare|summari[sz]e|interpret|assess|review|reason|why|cause|impact|outlook|context|recap)\b/i.test(text)) {
    return true;
  }
  return false;
}

/**
 * Pure SSE frame parser for `POST /ai/chat`.
 * Keeps incomplete trailing bytes in `remainder` so split TCP chunks parse cleanly.
 */
const MAX_SSE_BUFFER_CHARS = 65_536;

export function parseSseChunk(
  buffer: string,
  incoming: string,
): { events: SseEvent[]; remainder: string } {
  const combined = (buffer + incoming).replace(/\r\n/g, '\n');
  const blocks = combined.split('\n\n');
  const rawRemainder = blocks.pop() ?? '';
  const remainder = rawRemainder.length > MAX_SSE_BUFFER_CHARS ? '' : rawRemainder;
  const events: SseEvent[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        event = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) continue;
    const raw = dataLines.join('\n');
    try {
      events.push({ event, data: JSON.parse(raw) });
    } catch {
      events.push({ event, data: raw });
    }
  }

  return { events, remainder };
}

/**
 * Stream a conversational turn from `POST /ai/chat`.
 *
 * All tokens emitted by the server have ALREADY passed `ComplianceGate` so
 * streaming never leaks unchecked advice to the browser.
 */
export async function streamChatTurn(
  args: {
    text: string;
    pageContext?: ChatPageContext;
    signal?: AbortSignal;
  },
  handlers: {
    onMeta?: (meta: ChatMeta) => void;
    onToken?: (delta: string, accumulated: string) => void;
  },
): Promise<ChatStreamResult> {
  const token = getToken();
  if (!token) return { status: 'unauthenticated' };

  const doFetch = (bearer: string) =>
    fetch(`${API_URL}/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearer}`,
      },
      body: JSON.stringify({
        text: args.text,
        inputMode: 'text',
        pageContext: args.pageContext,
      }),
      signal: args.signal,
    });

  let res: Response;
  try {
    res = await doFetch(token);
    if (res.status === 401) {
      const refreshed = await refreshSessionToken();
      const nextToken = getToken();
      if (refreshed && nextToken) {
        res = await doFetch(nextToken);
      }
    }
  } catch {
    return { status: 'unavailable' };
  }

  if (res.status === 401) return { status: 'unauthenticated' };
  if (res.status === 429) {
    const quota = asQuotaExhausted(await res.json().catch(() => null));
    return quota ? { status: 'quota-exhausted', quota } : { status: 'rate-limited' };
  }
  if (!res.ok || !res.body) return { status: 'unavailable' };

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulated = '';
  let donePayload: ChatDone | null = null;
  let sawError = false;
  let quotaError: AiQuotaExhausted | null = null;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      const parsed = parseSseChunk(buffer, chunk);
      buffer = parsed.remainder;

      for (const evt of parsed.events) {
        if (evt.event === 'meta' && evt.data && typeof evt.data === 'object') {
          handlers.onMeta?.(evt.data as ChatMeta);
        } else if (evt.event === 'token' && evt.data && typeof evt.data === 'object') {
          const delta = (evt.data as { delta?: unknown }).delta;
          if (typeof delta === 'string') {
            accumulated += delta;
            handlers.onToken?.(delta, accumulated);
          }
        } else if (evt.event === 'done' && evt.data && typeof evt.data === 'object') {
          donePayload = evt.data as ChatDone;
        } else if (evt.event === 'error') {
          sawError = true;
          quotaError = asQuotaExhausted(evt.data) ?? quotaError;
        }
      }
    }
  } catch {
    if (donePayload) return { status: 'ok', done: donePayload };
    return { status: 'unavailable' };
  }

  if (quotaError) return { status: 'quota-exhausted', quota: quotaError };
  if (sawError) return { status: 'unavailable' };
  if (donePayload) return { status: 'ok', done: donePayload };
  // Never report an unterminated partial stream as a complete answer.
  return { status: 'unavailable' };
}

export interface PersistedMessage {
  id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  intent?: string | null;
}

/** Restore today's persistent conversation from `GET /ai/conversation`. */
export async function restoreTodayConversation(limit = 30): Promise<PersistedMessage[] | null> {
  if (!getToken()) return null;
  try {
    const res = (await api(`/ai/conversation?limit=${limit}`)) as
      | { messages?: PersistedMessage[] }
      | null;
    if (!res || !Array.isArray(res.messages) || res.messages.length === 0) return null;
    return res.messages.filter(
      (m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim().length > 0,
    );
  } catch {
    return null;
  }
}
