'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { API_URL, getToken, renewSession } from '@/lib/api';

/**
 * M6 live push for the Intelligence screen.
 *
 * One Server-Sent Events stream (`GET /workstation/stream`), read with fetch
 * so the token travels in the Authorization header, never in a URL. The
 * stream carries change notices only; on each one the screen re-reads the
 * matching route through React Query, so what it shows always comes from the
 * guarded REST routes. While the stream is up the screen's polling slows to a
 * safety net; when it drops, polling returns to its normal pace at once.
 *
 * Every (re)connect re-reads everything, so a notice missed while the stream
 * was down, or a reconnect to a different API server, loses nothing.
 */

// ------------------------------------------------------------------ parsing

export interface SseFrame {
  event: string;
  id: string | null;
  data: unknown;
}

/** Splits a text buffer into complete SSE frames and the incomplete rest. Comment lines are dropped. */
export function parseSse(buffer: string): { frames: SseFrame[]; rest: string } {
  const normalised = buffer.replace(/\r\n/g, '\n');
  const parts = normalised.split('\n\n');
  const rest = parts.pop() ?? '';
  const frames: SseFrame[] = [];
  for (const part of parts) {
    let event = 'message';
    let id: string | null = null;
    const data: string[] = [];
    for (const line of part.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'id') id = value;
      else if (field === 'data') data.push(value);
    }
    if (!data.length) continue;
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(data.join('\n'));
    } catch {
      continue; // a frame that is not ours is ignored, never guessed at
    }
    frames.push({ event, id, data: parsed });
  }
  return { frames, rest };
}

/** Reconnect delay: doubling from 1 s to 30 s, with jitter so tabs do not reconnect in step. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.5 + random() / 2));
}

/** Silence longer than this (two missed heartbeats) means the stream is dead even if the socket is not. */
export const LIVE_SILENCE_MS = 45_000;

// ------------------------------------------------------------------ state

export type LiveStatus = 'off' | 'connecting' | 'live' | 'reconnecting' | 'polling';
export type FeedState = 'live' | 'stale' | 'unavailable';

export interface LiveState {
  status: LiveStatus;
  /** Why the screen is polling instead (shown in the chip's title). */
  note: string | null;
  /** The API's own feed state, from the last `market` notice; null until one arrives. */
  feed: FeedState | null;
  feedAsOf: string | null;
  /** When the last notice of any kind arrived. */
  lastEventAt: number | null;
}

const INITIAL: LiveState = { status: 'off', note: null, feed: null, feedAsOf: null, lastEventAt: null };
let state: LiveState = INITIAL;
const listeners = new Set<() => void>();

function setState(patch: Partial<LiveState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function liveState(): LiveState {
  return state;
}

export function useLiveState(): LiveState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => INITIAL,
  );
}

/**
 * A polling interval that slows to a safety net while the stream is live
 * (notices do the work then) and returns to `ms` the moment it is not.
 */
export function liveInterval(ms: number): () => number {
  return () => (state.status === 'live' ? Math.max(ms * 6, 60_000) : ms);
}

// ------------------------------------------------------------------ notices -> queries

const PASS_KEYS = ['pipeline', 'decisions', 'core', 'agents', 'evidence', 'chart', 'market'];
/** A pass announces every step; the stage's closed candles are complete only when it has finished. */
const STAGE_KEYS = ['stage', 'stage-candles', 'stage-blocks'];
const AGENT_KEYS = ['agents', 'core', 'activity', 'agent'];

function invalidate(client: QueryClient, groups: readonly string[]): void {
  void client.invalidateQueries({
    predicate: (q) => q.queryKey[0] === 'intelligence' && groups.includes(String(q.queryKey[1])),
  });
}

/** What each notice re-reads. Exported for the tests. */
export function applyNotice(client: QueryClient, frame: SseFrame, firstHello: boolean): void {
  switch (frame.event) {
    case 'hello':
      // A reconnect: anything may have changed meanwhile.
      if (!firstHello) void client.invalidateQueries({ queryKey: ['intelligence'] });
      return;
    case 'pass':
      invalidate(client, PASS_KEYS);
      if ((frame.data as { status?: unknown } | null)?.status === 'ok') invalidate(client, STAGE_KEYS);
      return;
    case 'agents':
      invalidate(client, AGENT_KEYS);
      return;
    case 'market': {
      const d = (frame.data ?? {}) as { state?: unknown; asOf?: unknown };
      const feed = d.state === 'live' || d.state === 'stale' || d.state === 'unavailable' ? d.state : null;
      setState({ feed, feedAsOf: typeof d.asOf === 'string' ? d.asOf : null });
      invalidate(client, ['market']);
      return;
    }
    case 'access':
      void client.invalidateQueries({ queryKey: ['intelligence', 'access'] });
      return;
    default:
      return;
  }
}

// ------------------------------------------------------------------ connection

/** When to try again after asking for a new token. Null only when the session was refused. */
async function afterRenewal(attempt: number): Promise<{ ms: number; note: string | null } | null> {
  const renewal = await renewSession();
  if (renewal === 'refused') return null;
  return renewal === 'renewed' ? { ms: 0, note: null } : { ms: backoffMs(attempt), note: 'Connection lost' };
}

/**
 * Keeps one live stream open while `enabled` (the screen is mounted and the
 * customer has access). Safe to mount once; unmount closes it.
 */
export function useIntelligenceLive(enabled: boolean): void {
  const client = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let attempt = 0;
    let everConnected = false;
    let controller: AbortController | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let watchdog: ReturnType<typeof setTimeout> | null = null;

    const later = (ms: number, note: string | null) => {
      if (disposed) return;
      setState({ status: everConnected ? 'reconnecting' : 'polling', note });
      retryTimer = setTimeout(() => void connect(), ms);
    };
    const stopWatchdog = () => {
      if (watchdog) clearTimeout(watchdog);
      watchdog = null;
    };
    const armWatchdog = () => {
      stopWatchdog();
      watchdog = setTimeout(() => controller?.abort(), LIVE_SILENCE_MS);
    };

    const connect = async (): Promise<void> => {
      if (disposed) return;
      const token = getToken();
      if (!token) {
        setState({ status: 'polling', note: 'Not signed in' });
        return;
      }
      setState({ status: everConnected ? 'reconnecting' : 'connecting' });
      controller = new AbortController();
      let next: { ms: number; note: string | null } | null = { ms: backoffMs(attempt), note: 'Connection lost' };
      try {
        const res = await fetch(`${API_URL}/workstation/stream`, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
          signal: controller.signal,
          cache: 'no-store',
        });
        if (res.status === 401) {
          // An expired access token: refresh it once, then try again straight away.
          next = await afterRenewal(attempt);
          if (!next) setState({ status: 'polling', note: 'Signed out' });
          return;
        }
        if (res.status === 403) {
          next = null;
          setState({ status: 'off', note: 'No Intelligence access' });
          void client.invalidateQueries({ queryKey: ['intelligence', 'access'] });
          return;
        }
        if (!res.ok || !res.body) {
          const retryAfter = Number(res.headers.get('Retry-After'));
          next = {
            ms: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoffMs(attempt),
            note: res.status === 503 ? 'Live updates are busy' : `Live updates unavailable (${res.status})`,
          };
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let firstHello = !everConnected;
        armWatchdog();
        while (!disposed) {
          const { done, value } = await reader.read();
          if (done) break;
          armWatchdog();
          const parsed = parseSse(buffer + decoder.decode(value, { stream: true }));
          buffer = parsed.rest;
          for (const frame of parsed.frames) {
            if (frame.event === 'hello') {
              everConnected = true;
              attempt = 0;
              setState({ status: 'live', note: null });
            }
            setState({ lastEventAt: Date.now() });
            applyNotice(client, frame, firstHello);
            if (frame.event === 'hello') firstHello = false;
            if (frame.event === 'access') {
              next = null;
              setState({ status: 'off', note: 'No Intelligence access' });
            } else if (frame.event === 'bye') {
              const reason = (frame.data as { reason?: string } | null)?.reason;
              if (reason === 'token-expiry') next = await afterRenewal(attempt);
              else if (reason === 'replaced') next = null;
              else next = { ms: backoffMs(attempt), note: reason === 'shutdown' ? 'Server restarting' : 'Connection lost' };
              if (reason === 'replaced') setState({ status: 'polling', note: 'Live updates moved to a newer tab' });
            }
          }
        }
      } catch {
        // network error or watchdog abort: retry below
      } finally {
        stopWatchdog();
        if (!disposed && next) {
          attempt += 1;
          later(next.ms, next.note);
        }
      }
    };

    void connect();
    return () => {
      disposed = true;
      controller?.abort();
      stopWatchdog();
      if (retryTimer) clearTimeout(retryTimer);
      setState(INITIAL);
    };
  }, [enabled, client]);
}
