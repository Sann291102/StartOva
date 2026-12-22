import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PROCESSES, emitHeartbeat, processPortFromEnv, processUrlFromEnv, type ProcessSpec } from '@startova/ai-core';
import { LeaderElectionService } from '../common/leader-election';
import { PrismaService } from '../prisma/prisma.service';
import { TelemetryService } from '../telemetry/telemetry.service';

const PROBE_JOB = 'service-probe';
export const PROBE_MS = Number(process.env.SERVICE_PROBE_MS ?? 30_000);
const PROBE_TIMEOUT_MS = 3_000;

export interface ProbeResult {
  processId: string;
  ok: boolean;
  status: 'ok' | 'degraded' | 'error';
  latencyMs: number;
  detail: string;
  url: string | null;
  /** What the process reported about itself, kept verbatim where it is bounded (see `reportedState`). */
  reported?: Record<string, unknown>;
}

/**
 * The parts of a /health body worth keeping on the probe heartbeat. Only the
 * live-feed bridge reports more than up/degraded today: its Dhan feed state,
 * tick freshness and who it served (packages/market-data/src/distribution).
 * Bounded so a misbehaving process cannot bloat the heartbeat row.
 */
export function reportedState(body: Record<string, unknown> | null): Record<string, unknown> | undefined {
  if (!body) return undefined;
  const out: Record<string, unknown> = {};
  for (const k of ['marketOpen', 'feedStatus', 'feedReason', 'lastTickAt', 'lastTickAgeMs', 'ticksLastMinute']) {
    if (k in body) out[k] = body[k];
  }
  const cred = body.credential as Record<string, unknown> | undefined;
  if (cred && typeof cred === 'object') {
    out.credential = {
      healthy: cred.healthy === true,
      lastFault: typeof cred.lastFault === 'string' ? cred.lastFault.slice(0, 200) : null,
      // Advisory, from the token's own expiry. The fingerprint is never copied.
      minutesLeft: finiteOrNull(cred.minutesLeft),
    };
  }
  // Task 5: the feed's own reliability signals, each copied field by field and
  // bounded, so nothing unexpected from the bridge reaches the console.
  const liveness = body.liveness as Record<string, unknown> | null | undefined;
  if (liveness && typeof liveness === 'object') {
    out.liveness = {
      lastActivityAt: typeof liveness.lastActivityAt === 'string' ? liveness.lastActivityAt.slice(0, 40) : null,
      silenceTimeoutMs: finiteOrNull(liveness.silenceTimeoutMs),
      armed: liveness.armed === true,
      silenceReconnects: finiteOrNull(liveness.silenceReconnects) ?? 0,
    };
  }
  const scrip = body.scripMaster as Record<string, unknown> | null | undefined;
  if (scrip && typeof scrip === 'object') {
    out.scripMaster = {
      source: scrip.source === 'cache' ? 'cache' : scrip.source === 'download' ? 'download' : null,
      cacheAgeHours: finiteOrNull(scrip.cacheAgeHours),
      downloadError: typeof scrip.downloadError === 'string' ? scrip.downloadError.slice(0, 120) : null,
    };
  }
  const legs = body.optionLegs as Record<string, unknown> | null | undefined;
  if (legs && typeof legs === 'object') out.optionLegs = { streaming: finiteOrNull(legs.streaming) ?? 0 };
  const coord = body.coordinator as { totalRateLimitEvents?: unknown; totalQueueShed?: unknown; families?: unknown } | undefined;
  if (coord && typeof coord === 'object') {
    const families: Record<string, { breakerOpen: boolean; queueDepth: number; rateLimitEvents: number }> = {};
    if (coord.families && typeof coord.families === 'object') {
      for (const [name, f] of Object.entries(coord.families as Record<string, Record<string, unknown>>).slice(0, 8)) {
        if (!/^[a-z-]{1,24}$/.test(name) || !f || typeof f !== 'object') continue;
        const breaker = f.breaker as Record<string, unknown> | undefined;
        families[name] = {
          breakerOpen: breaker?.open === true,
          queueDepth: finiteOrNull(f.queueDepth) ?? 0,
          rateLimitEvents: finiteOrNull(f.rateLimitEvents) ?? 0,
        };
      }
    }
    out.coordinator = {
      rateLimitEvents: finiteOrNull(coord.totalRateLimitEvents) ?? 0,
      queueShed: finiteOrNull(coord.totalQueueShed) ?? 0,
      families,
    };
  }
  const dist = body.distribution as { since?: unknown; consumers?: unknown } | undefined;
  if (dist && Array.isArray(dist.consumers)) {
    out.distribution = { since: dist.since ?? null, consumers: dist.consumers.slice(0, 20) };
  }
  if (JSON.stringify(out).length > 16_000) delete out.distribution;
  return Object.keys(out).length ? out : undefined;
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Where the API reaches a process. The configured URL wins; otherwise the
 * local default port on loopback. Returns null for processes with no probe.
 */
export function probeUrl(p: ProcessSpec, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!p.healthPath) return null;
  const raw = processUrlFromEnv(p, env);
  // Origin env vars (e.g. WEB_ORIGIN set by start-all-with-tunnels) can be a
  // comma-separated list of allowed origins; take the first non-empty entry.
  const configured = raw ? raw.split(',')[0].trim() : '';
  if (configured) {
    const candidate = configured.replace(/\/$/, '') + p.healthPath;
    if (safePathname(candidate) !== null) return candidate;
  }
  // Loopback only where every process shares one host (the local stack). In a
  // container, 127.0.0.1 is the API's own container, so a loopback probe of
  // another service would fail every time and paint a false red; there an
  // unconfigured process is reported as unknown instead.
  const loopback = (env.SERVICE_PROBE_LOOPBACK ?? (env.NODE_ENV === 'production' ? 'false' : 'true')).toLowerCase() !== 'false';
  if (!loopback) return null;
  const port = processPortFromEnv(p, env) ?? (p.defaultPort ? String(p.defaultPort) : null);
  if (!port) return null;
  return `http://127.0.0.1:${port}${p.healthPath}`;
}

/**
 * Whether a process should be probed at all.
 *
 * `startedBy: 'manual'` processes (the market-data ingestor, the company-data
 * worker) are not started by this stack, so probing them by default painted
 * two permanent red "errors" on every health surface - noise that trains the
 * eye to ignore red. They are probed only when deliberately configured: their
 * URL env var is set, or their id is listed in SERVICE_PROBE_INCLUDE.
 */
export function shouldProbe(p: ProcessSpec, env: NodeJS.ProcessEnv = process.env): boolean {
  if (p.startedBy !== 'manual') return true;
  if (processUrlFromEnv(p, env)) return true;
  const include = (env.SERVICE_PROBE_INCLUDE ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return include.includes(p.id);
}

/**
 * Infrastructure layer: asks each process whether it is alive, every 30 s,
 * and records the answer as a `probe` heartbeat on `process.<id>`.
 *
 * A probe proves the process answers HTTP. It does NOT prove its agents are
 * working — that is what their own heartbeats and runs are for — and the
 * registry keeps the two apart.
 */
@Injectable()
export class ServiceProbeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ServiceProbeService.name);
  private timer: NodeJS.Timeout | null = null;
  private probing = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly telemetry: TelemetryService,
    private readonly leader: LeaderElectionService,
  ) {}

  onModuleInit(): void {
    if ((process.env.SERVICE_PROBE_ENABLED ?? 'true').toLowerCase() === 'false') return;
    this.leader.register(PROBE_JOB);
    this.timer = setInterval(() => void this.tick().catch((err) => this.logger.warn(`probe tick failed: ${errText(err)}`)), PROBE_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<ProbeResult[]> {
    if (this.probing || !this.leader.isLeader(PROBE_JOB)) return [];
    this.probing = true;
    try {
      const notRun = PROCESSES.filter((p) => p.id !== 'api' && !shouldProbe(p));
      for (const p of notRun) {
        // Said once per tick as `disabled`, so the registry shows "not part of
        // this stack" instead of a stale error from an older probe.
        this.telemetry.heartbeat({
          componentId: `process.${p.id}`,
          status: 'disabled',
          kind: 'probe',
          detail: `Not started by this stack (${p.startedBy}); not probed. Set SERVICE_PROBE_INCLUDE=${p.id} to probe it.`,
          at: Date.now(),
        });
      }
      const results = await Promise.all(PROCESSES.filter((p) => p.id !== 'api' && shouldProbe(p)).map((p) => this.probe(p)));
      for (const r of results) {
        // Not reachable by configuration: no beat, so the registry says
        // "unknown — no URL configured" rather than a fabricated "down".
        if (!r.url && r.processId !== 'postgres') continue;
        this.telemetry.heartbeat({
          componentId: `process.${r.processId}`,
          status: r.status,
          kind: 'probe',
          detail: r.detail,
          error: r.ok ? undefined : r.detail,
          meta: { latencyMs: r.latencyMs, url: r.url ? safePathname(r.url) : null, ...(r.reported ? { reported: r.reported } : {}) },
          at: Date.now(),
        });
      }
      const down = results.filter((r) => r.url && !r.ok).map((r) => r.processId);
      emitHeartbeat('api.service-probe', 'ok', {
        detail: `${results.filter((r) => r.url || r.processId === 'postgres').length} process(es) probed${down.length ? `; not answering: ${down.join(', ')}` : ''}`,
      });
      return results;
    } finally {
      this.probing = false;
    }
  }

  async probe(p: ProcessSpec): Promise<ProbeResult> {
    const startedAt = Date.now();
    if (p.id === 'postgres') {
      try {
        await this.prisma.$queryRaw`SELECT 1`;
        return { processId: p.id, ok: true, status: 'ok', latencyMs: Date.now() - startedAt, detail: 'SELECT 1 answered', url: null };
      } catch (err) {
        return { processId: p.id, ok: false, status: 'error', latencyMs: Date.now() - startedAt, detail: errText(err), url: null };
      }
    }
    const url = probeUrl(p);
    if (!url) return { processId: p.id, ok: false, status: 'error', latencyMs: 0, detail: 'no probe URL', url: null };
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
      const latencyMs = Date.now() - startedAt;
      let body: Record<string, unknown> | null = null;
      try {
        body = (await res.json()) as Record<string, unknown>;
      } catch {
        body = null;
      }
      if (!res.ok) {
        return { processId: p.id, ok: false, status: 'error', latencyMs, detail: `HTTP ${res.status} from ${safePathname(url) ?? url}`, url };
      }
      // A process that answers but says it is degraded is up, and degraded.
      const declared = typeof body?.status === 'string' ? body.status.toLowerCase() : 'ok';
      const degraded = declared === 'degraded' || declared === 'warn';
      return {
        processId: p.id,
        ok: true,
        status: degraded ? 'degraded' : 'ok',
        latencyMs,
        detail: degraded ? `answered ${res.status}, reports degraded${typeof body?.reason === 'string' ? `: ${body.reason}` : ''}` : `answered ${res.status} in ${latencyMs} ms`,
        url,
        reported: reportedState(body),
      };
    } catch (err) {
      return { processId: p.id, ok: false, status: 'error', latencyMs: Date.now() - startedAt, detail: errText(err), url };
    }
  }
}

function safePathname(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return null;
  }
}

function errText(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError') return `no answer within ${PROBE_TIMEOUT_MS} ms`;
    const cause = (err as Error & { cause?: { code?: string } }).cause?.code;
    return cause ? `${err.message} (${cause})` : err.message;
  }
  return String(err);
}
