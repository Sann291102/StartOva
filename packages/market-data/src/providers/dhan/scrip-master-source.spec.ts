import { describe, expect, it, vi } from 'vitest';
import { loadScripMasterCsv, OptionLegLedger } from './scrip-master-source';

const GOOD = 'x'.repeat(2_000);

function deps(over: Partial<Parameters<typeof loadScripMasterCsv>[0]> = {}) {
  const saved: string[] = [];
  const sleeps: number[] = [];
  return {
    saved,
    sleeps,
    d: {
      download: vi.fn(async () => GOOD),
      readCache: vi.fn(async () => null as { csv: string; savedAt: number } | null),
      writeCache: vi.fn(async (csv: string) => {
        saved.push(csv);
      }),
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
      now: () => 10 * 3_600_000,
      ...over,
    },
  };
}

describe('loadScripMasterCsv', () => {
  it('downloads and keeps a local copy', async () => {
    const h = deps();
    const r = await loadScripMasterCsv(h.d);
    expect(r).toMatchObject({ source: 'download', cacheAgeMs: null, downloadError: null });
    expect(h.saved).toEqual([GOOD]);
  });

  it('retries with backoff before giving up on the download', async () => {
    const download = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('HTTP 503'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(GOOD);
    const h = deps({ download });
    const r = await loadScripMasterCsv(h.d);
    expect(r.source).toBe('download');
    expect(download).toHaveBeenCalledTimes(3);
    expect(h.sleeps).toEqual([2_000, 4_000]);
  });

  it('falls back to the local copy, with its age, when every attempt fails', async () => {
    const h = deps({
      download: vi.fn(async () => {
        throw new Error('getaddrinfo ENOTFOUND');
      }),
      readCache: vi.fn(async () => ({ csv: GOOD, savedAt: 4 * 3_600_000 })),
    });
    const r = await loadScripMasterCsv(h.d);
    expect(r).toEqual({ csv: GOOD, source: 'cache', cacheAgeMs: 6 * 3_600_000, downloadError: 'getaddrinfo ENOTFOUND' });
    expect(h.saved).toHaveLength(0);
  });

  it('treats a truncated download as a failure, not an empty universe', async () => {
    const h = deps({
      download: vi.fn(async () => 'SEM_EXM_EXCH_ID\n'),
      readCache: vi.fn(async () => ({ csv: GOOD, savedAt: 0 })),
    });
    const r = await loadScripMasterCsv(h.d);
    expect(r.source).toBe('cache');
    expect(r.downloadError).toMatch(/truncated/);
    expect(h.saved).toHaveLength(0);
  });

  it('fails boot only when there is no download and no copy', async () => {
    const h = deps({
      download: vi.fn(async () => {
        throw new Error('HTTP 500');
      }),
    });
    await expect(loadScripMasterCsv(h.d)).rejects.toThrow(/no local copy/);
  });

  it('a cache that cannot be written does not fail boot', async () => {
    const h = deps({
      writeCache: vi.fn(async () => {
        throw new Error('EACCES');
      }),
    });
    await expect(loadScripMasterCsv(h.d)).resolves.toMatchObject({ source: 'download' });
  });
});

describe('OptionLegLedger', () => {
  it('reports only legs it did not already hold', () => {
    const l = new OptionLegLedger();
    expect(l.touch(['a', 'b'], 0)).toEqual(['a', 'b']);
    expect(l.touch(['b', 'c'], 10)).toEqual(['c']);
    expect(l.size).toBe(3);
  });

  it('releases legs nobody has wanted for the idle period, and keeps the rest', () => {
    const l = new OptionLegLedger();
    l.touch(['a', 'b'], 0);
    l.touch(['b'], 20 * 60_000);
    expect(l.sweep(30 * 60_000, 30 * 60_000)).toEqual(['a']);
    expect(l.has('a')).toBe(false);
    expect(l.has('b')).toBe(true);
    // A released leg asked for again counts as new.
    expect(l.touch(['a'], 31 * 60_000)).toEqual(['a']);
  });

  it('forget() drops legs whose subscribe failed', () => {
    const l = new OptionLegLedger();
    l.touch(['a', 'b'], 0);
    l.forget(['a']);
    expect(l.has('a')).toBe(false);
    expect(l.size).toBe(1);
  });
});
