/**
 * Where the feed bridge gets Dhan's instrument master at boot.
 *
 * ── THE FAILURE THIS REMOVES ──────────────────────────────────────────────
 *
 * The bridge downloaded the master once, with no timeout and no retry, and a
 * failed download rejected `main()`, so the process exited. If Dhan's static
 * file host was slow or down, the bridge could not start at all, and every
 * consumer (paper fills, gates, Intelligence, Sentinel, the web app) lost its
 * prices, even though the live socket and REST API were fine.
 *
 * Now: a bounded download, retried with backoff, and on success the CSV is
 * kept on disk. When every attempt fails, the last good copy is used and its
 * age is reported. Only with no copy at all does boot fail, as before.
 *
 * Everything is injected (download, file access, sleep, clock), so the policy
 * is tested without a network or a file system.
 */

export interface ScripMasterSourceDeps {
  /** Fetch the CSV text. Should reject on HTTP errors and time out on its own. */
  download: () => Promise<string>;
  /** The cached CSV and when it was written, or null when there is none. */
  readCache: () => Promise<{ csv: string; savedAt: number } | null>;
  writeCache: (csv: string) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
  /** Download attempts before falling back. Default 3. */
  attempts?: number;
  /** Delay before retry n (1-based) is `baseDelayMs * 2^(n-1)`. Default 2000. */
  baseDelayMs?: number;
  /**
   * A download shorter than this is treated as a failure: an empty or
   * truncated body would otherwise parse into an empty universe. Default 1000.
   */
  minLength?: number;
}

export interface ScripMasterLoad {
  csv: string;
  source: 'download' | 'cache';
  /** How old the cached copy is, when it was used. */
  cacheAgeMs: number | null;
  /** The last download error, when the cache was used. */
  downloadError: string | null;
}

export async function loadScripMasterCsv(deps: ScripMasterSourceDeps): Promise<ScripMasterLoad> {
  const attempts = Math.max(1, deps.attempts ?? 3);
  const base = deps.baseDelayMs ?? 2_000;
  const minLength = deps.minLength ?? 1_000;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? (() => undefined);

  let lastError = 'unknown error';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const csv = await deps.download();
      if (csv.length < minLength) throw new Error(`scrip master looked truncated (${csv.length} bytes)`);
      try {
        await deps.writeCache(csv);
      } catch (err) {
        // A cache that cannot be written costs only the fallback, never boot.
        log(`[scrip-master] could not save the local copy: ${message(err)}`);
      }
      return { csv, source: 'download', cacheAgeMs: null, downloadError: null };
    } catch (err) {
      lastError = message(err);
      log(`[scrip-master] download attempt ${attempt}/${attempts} failed: ${lastError}`);
      if (attempt < attempts) await sleep(base * 2 ** (attempt - 1));
    }
  }

  const cached = await deps.readCache().catch(() => null);
  if (cached && cached.csv.length >= minLength) {
    const cacheAgeMs = Math.max(0, now() - cached.savedAt);
    log(
      `[scrip-master] using the local copy saved ${Math.round(cacheAgeMs / 3_600_000)}h ago; ` +
        'instruments listed since then are missing until the next successful download',
    );
    return { csv: cached.csv, source: 'cache', cacheAgeMs, downloadError: lastError };
  }
  throw new Error(`scrip master unavailable: download failed (${lastError}) and there is no local copy`);
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Which on-demand option legs are still wanted.
 *
 * The bridge subscribes 15 strikes × CE/PE around spot for every chain someone
 * opens, and used to keep every leg forever. A long-running bridge therefore
 * crept toward Dhan's 5,000-instruments-per-connection limit, and the socket
 * replayed the whole set on every reconnect. A leg nobody has asked for in
 * `idleMs` is released.
 */
export class OptionLegLedger {
  private readonly lastWanted = new Map<string, number>();

  /** Mark legs as wanted now. Returns the ones not held before. */
  touch(ids: Iterable<string>, at: number): string[] {
    const fresh: string[] = [];
    for (const id of ids) {
      if (!this.lastWanted.has(id)) fresh.push(id);
      this.lastWanted.set(id, at);
    }
    return fresh;
  }

  has(id: string): boolean {
    return this.lastWanted.has(id);
  }

  /** Forget legs (for example after a failed subscribe). */
  forget(ids: Iterable<string>): void {
    for (const id of ids) this.lastWanted.delete(id);
  }

  /** Remove and return the legs nobody has wanted for `idleMs`. */
  sweep(at: number, idleMs: number): string[] {
    const stale: string[] = [];
    for (const [id, last] of this.lastWanted) {
      if (at - last >= idleMs) stale.push(id);
    }
    for (const id of stale) this.lastWanted.delete(id);
    return stale;
  }

  get size(): number {
    return this.lastWanted.size;
  }
}
