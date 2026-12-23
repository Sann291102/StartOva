import type { Renewal } from '../api';
import { backoffMs } from '../intelligence/live';

interface Options {
  url: string;
  /** Read for every connection: the token lives 15 minutes, the page for hours. */
  getToken: () => string | null;
  renewSession: () => Promise<Renewal>;
  /** Something changed: a message arrived, or may have while disconnected. */
  onChange: () => void;
}

/**
 * Keeps the bell's stream open for as long as the page lives.
 *
 * Every attempt uses the current token. A 401 asks for a new one and goes on;
 * only a refused session ends it. Other breaks are retried with growing pauses.
 * The list itself is polled as well, so nothing depends on this alone.
 *
 * Returns the function that closes it.
 */
export function openNotificationStream({ url, getToken, renewSession, onChange }: Options): () => void {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let wasOpen = false;

  /** One connection, from open to break. Returns the pause before the next, or null to stop. */
  const connection = async (): Promise<number | null> => {
    try {
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${getToken() ?? ''}`, Accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (res.status === 401) {
        const renewal = await renewSession();
        if (renewal === 'refused') return null;
        return renewal === 'renewed' && attempt === 0 ? 0 : backoffMs(attempt);
      }
      if (!res.ok || !res.body) return backoffMs(attempt);

      attempt = 0;
      if (wasOpen) onChange();
      wasOpen = true;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return backoffMs(attempt);
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        if (frames.some((frame) => frame.includes('event: notification'))) onChange();
      }
    } catch {
      return backoffMs(attempt);
    }
  };

  const run = async () => {
    const pause = await connection();
    if (pause === null || controller.signal.aborted) return;
    attempt += 1;
    timer = setTimeout(() => void run(), pause);
  };

  void run();
  return () => {
    controller.abort();
    if (timer) clearTimeout(timer);
  };
}
