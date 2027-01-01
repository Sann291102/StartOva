import { ConflictException } from '@nestjs/common';

/**
 * The pause after a losing trade. Pure logic: until when it runs, and what a
 * person reads when an order meets it.
 *
 * The daily limits ask for a reason and then let the order through. The pause
 * does not: the person chose its length beforehand, and the minutes after a loss
 * are when a reason is easiest to find. So it issues no token, and it only ever
 * holds orders that open something. Closing is always free.
 *
 * A losing trade is one whose closing booked a loss before charges, the same sum
 * the loss limit counts.
 */
export const DISCIPLINE_PAUSE = 'discipline_pause';

/** When the pause ends, or null when none is running at `at`. */
export function pauseEnd(lastLossAt: Date | null, pauseMinutes: number, at: Date): Date | null {
  if (!lastLossAt || pauseMinutes <= 0) return null;
  const end = new Date(lastLossAt.getTime() + pauseMinutes * 60_000);
  return end > at ? end : null;
}

const IST_TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
/** The first full minute at which an order passes again. */
const clock = (end: Date) => IST_TIME.format(new Date(Math.ceil(end.getTime() / 60_000) * 60_000));

export function pauseRefusal(end: Date): ConflictException {
  return new ConflictException({
    error: DISCIPLINE_PAUSE,
    message: `Your pause after a losing trade runs until ${clock(end)}. Until then you can close positions, but not open new ones.`,
    pausedUntil: end.toISOString(),
  });
}

/** One order that closes at a loss and opens the other side leaves no moment for the pause. */
export function turnRefusal(): ConflictException {
  return new ConflictException({
    error: DISCIPLINE_PAUSE,
    message: 'This order would close your position at a loss and open a new one at once. Close it first; your pause then starts.',
    pausedUntil: null,
  });
}

/** The same in words for the record of an agent, or null when it is the other refusal. */
export function pauseText(body: { error?: unknown; pausedUntil?: unknown }): string | null {
  if (body.error !== DISCIPLINE_PAUSE || typeof body.pausedUntil !== 'string') return null;
  return `Stopped by the account holder's own pause after a losing trade (until ${clock(new Date(body.pausedUntil))}).`;
}
