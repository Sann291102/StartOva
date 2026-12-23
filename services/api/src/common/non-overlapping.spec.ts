import { describe, expect, it } from 'vitest';
import { nonOverlapping } from './non-overlapping';

describe('nonOverlapping', () => {
  it('skips a run while the last one is still going, and runs again afterwards', async () => {
    let runs = 0;
    let release!: () => void;
    const job = nonOverlapping(async () => {
      runs += 1;
      await new Promise<void>((resolve) => (release = resolve));
    });
    const first = job();
    await job();
    expect(runs).toBe(1);
    release();
    await first;
    const third = job();
    expect(runs).toBe(2);
    release();
    await third;
  });

  it('is free again after a run that failed', async () => {
    let runs = 0;
    const job = nonOverlapping(async () => {
      runs += 1;
      throw new Error('no');
    });
    await expect(job()).rejects.toThrow('no');
    await expect(job()).rejects.toThrow('no');
    expect(runs).toBe(2);
  });
});
