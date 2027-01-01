import { HttpException } from '@nestjs/common';
import { pauseText } from '../discipline/discipline-pause';

/** `DisciplineLimitType`, in words. An unlisted one is shown as stored. */
const LIMIT_NAMES: Record<string, string> = {
  MAX_TRADES: 'number of trades',
  MAX_LOSS: 'loss',
  MAX_MINUTES: 'minutes of trading',
};

/**
 * Why the order engine refused, in words fit to store beside an agent's trade.
 *
 * Nest gives an exception built from an object the message "Conflict
 * Exception", so an entry stopped by the account holder's own daily limit was
 * recorded as exactly that and explained nothing. Only the human text is taken
 * from the body: it also carries a signed override token, which must never be
 * stored or shown.
 */
export function orderErrorText(err: unknown): string {
  if (err instanceof HttpException) {
    const body = err.getResponse();
    if (typeof body === 'object' && body !== null) {
      const b = body as { error?: unknown; limitType?: unknown; detail?: { limit?: unknown; current?: unknown }; message?: unknown };
      if (b.error === 'discipline_limit') {
        const name = LIMIT_NAMES[String(b.limitType)] ?? String(b.limitType);
        return `Stopped by the account holder's own daily limit: ${name} (limit ${String(b.detail?.limit)}, now ${String(b.detail?.current)}).`;
      }
      const paused = pauseText(b);
      if (paused) return paused;
      if (typeof b.message === 'string') return b.message;
      if (Array.isArray(b.message)) return b.message.join('; ');
    }
  }
  return err instanceof Error ? err.message : String(err);
}
