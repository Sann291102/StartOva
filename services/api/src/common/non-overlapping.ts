/**
 * A timed job that never overlaps itself. `setInterval` does not wait: when one
 * run takes longer than the interval, the next starts beside it and both work on
 * the same rows. A run that would overlap is skipped; the next tick picks the
 * work up.
 *
 * This covers one process. Across processes the job's lease does the same
 * (`leader-election.ts`).
 */
export function nonOverlapping(run: () => Promise<void>): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await run();
    } finally {
      running = false;
    }
  };
}
