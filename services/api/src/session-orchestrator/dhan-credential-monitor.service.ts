import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { emitHeartbeat } from '@startova/ai-core';
import { LeaderElectionService } from '../common/leader-election';
import { nonOverlapping } from '../common/non-overlapping';
import { NotificationService } from '../notification/notification.service';
import { PrismaService } from '../prisma/prisma.service';
import { notifyOperators } from './operator-alerts';

export const DHAN_CREDENTIAL_COMPONENT = 'api.dhan-credential';
const JOB = 'dhan-credential-monitor';
const TICK_MS = Number(process.env.DHAN_CREDENTIAL_MONITOR_MS ?? 60_000);
const RENEW_HINT = 'Run `npm run dhan:login` to renew it.';

/** What the live-feed bridge's /health says about its credential. */
export interface BridgeCredentialRead {
  reachable: boolean;
  healthy: boolean | null;
  source: string | null;
  lastFault: string | null;
  tokenExpiresAt: string | null;
  fingerprint: string | null;
}

export type CredentialLevel = 'ok' | 'warn-180' | 'warn-60' | 'expired' | 'rejected' | 'missing' | 'unknown';

export interface CredentialAssessment {
  level: CredentialLevel;
  /** Heartbeat status this maps to. */
  status: 'ok' | 'degraded' | 'error';
  minutesLeft: number | null;
  detail: string;
}

function ist(iso: string): string {
  return `${new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })} IST`;
}

/**
 * Pure: classify the bridge's credential read. Thresholds are the two points
 * at which a human can still act before the market notices: three hours out
 * (renew at a convenient moment) and one hour out (renew now).
 */
export function assessCredential(read: BridgeCredentialRead, now: number = Date.now()): CredentialAssessment {
  if (!read.reachable) {
    return { level: 'unknown', status: 'degraded', minutesLeft: null, detail: 'The live-feed bridge did not answer, so the Dhan token cannot be checked.' };
  }
  const exp = read.tokenExpiresAt ? Date.parse(read.tokenExpiresAt) : NaN;
  const minutesLeft = Number.isFinite(exp) ? Math.floor((exp - now) / 60_000) : null;
  if (minutesLeft !== null && minutesLeft <= 0) {
    return { level: 'expired', status: 'error', minutesLeft, detail: `The Dhan access token expired at ${ist(read.tokenExpiresAt as string)}. Market data has stopped. ${RENEW_HINT}` };
  }
  if (read.healthy === false && (read.source === 'none' || !read.fingerprint)) {
    return { level: 'missing', status: 'error', minutesLeft, detail: `No Dhan access token is installed, so there is no market data. ${RENEW_HINT}` };
  }
  if (read.healthy === false) {
    return {
      level: 'rejected',
      status: 'error',
      minutesLeft,
      detail: `Dhan is refusing the access token${read.lastFault ? ` (${read.lastFault})` : ''}. Market data has stopped. ${RENEW_HINT}`,
    };
  }
  if (minutesLeft === null) {
    return { level: 'ok', status: 'ok', minutesLeft, detail: `Dhan token accepted (source ${read.source ?? '?'}); it states no expiry.` };
  }
  const life = `${Math.floor(minutesLeft / 60)}h ${minutesLeft % 60}m`;
  const at = ist(read.tokenExpiresAt as string);
  if (minutesLeft <= 60) return { level: 'warn-60', status: 'degraded', minutesLeft, detail: `Dhan token expires in ${life} (${at}). ${RENEW_HINT}` };
  if (minutesLeft <= 180) return { level: 'warn-180', status: 'degraded', minutesLeft, detail: `Dhan token expires in ${life} (${at}). ${RENEW_HINT}` };
  return { level: 'ok', status: 'ok', minutesLeft, detail: `Dhan token valid for ${life} (expires ${at}).` };
}

/**
 * Watches the Dhan access token's life and says so loudly before it runs out.
 *
 * Reads the bridge's /health (the process that actually holds the token) every
 * minute: no Dhan call, no token ever handled here. Emits a heartbeat on
 * `api.dhan-credential` (ok / degraded under three hours / error once expired
 * or refused) so every health surface shows it, and notifies the operators in
 * OPERATOR_ALERT_EMAILS (never customers) once per token per threshold — a
 * deduplicated alert, not a nag every minute.
 */
@Injectable()
export class DhanCredentialMonitorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DhanCredentialMonitorService.name);
  private timer: NodeJS.Timeout | null = null;
  private lastLevel: CredentialLevel | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly leader: LeaderElectionService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  onModuleInit(): void {
    if ((process.env.DHAN_CREDENTIAL_MONITOR_ENABLED ?? 'true').toLowerCase() === 'false') return;
    this.leader.register(JOB);
    const check = nonOverlapping(async () => void (await this.tick()));
    this.timer = setInterval(() => void check().catch((e) => this.logger.warn(`credential check failed: ${e}`)), TICK_MS);
    this.timer.unref?.();
    setTimeout(() => void check().catch(() => undefined), 10_000).unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick(now: number = Date.now()): Promise<CredentialAssessment | null> {
    if (!this.leader.isLeader(JOB)) return null;
    const read = await this.readBridge();
    const a = assessCredential(read, now);
    emitHeartbeat(DHAN_CREDENTIAL_COMPONENT, a.status, {
      detail: a.detail,
      meta: { level: a.level, minutesLeft: a.minutesLeft, source: read.source, fingerprint: read.fingerprint },
      ...(a.status === 'error' ? { error: a.detail } : {}),
    });
    if (a.level !== this.lastLevel) {
      if (a.status === 'ok') this.logger.log(a.detail);
      else this.logger.warn(a.detail);
      this.lastLevel = a.level;
    }
    if (a.level !== 'ok' && a.level !== 'unknown') await this.alertOperators(a, read, now);
    return a;
  }

  private async alertOperators(a: CredentialAssessment, read: BridgeCredentialRead, now: number): Promise<void> {
    // One alert per token per level: a renewed token (new fingerprint) can
    // alert again; the same token at the same level never does. With no token
    // at all there is no fingerprint, so the IST date stands in for it - one
    // "no token" alert per day, not one ever.
    const day = new Date(now + 330 * 60_000).toISOString().slice(0, 10);
    const dedupeKey = `dhan-token:${read.fingerprint ?? `none-${day}`}:${a.level}`;
    const title =
      a.level === 'expired' || a.level === 'rejected' || a.level === 'missing'
        ? 'Dhan token has stopped working — market data is down'
        : 'Dhan token expires soon';
    try {
      await notifyOperators({ prisma: this.prisma, notifications: this.notifications, logger: this.logger }, { title, body: a.detail, dedupeKey });
    } catch (err) {
      this.logger.warn(`could not record the Dhan token alert: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async readBridge(): Promise<BridgeCredentialRead> {
    const base = (process.env.DHAN_LIVE_URL || 'http://127.0.0.1:4600').replace(/\/$/, '');
    try {
      const res = await fetch(`${base}/health`, { headers: { 'x-startova-caller': 'api' }, signal: AbortSignal.timeout(4_000) });
      if (!res.ok) return { reachable: false, healthy: null, source: null, lastFault: null, tokenExpiresAt: null, fingerprint: null };
      const body = (await res.json()) as { credential?: Partial<BridgeCredentialRead> & { healthy?: boolean } };
      const c = body.credential ?? {};
      return {
        reachable: true,
        healthy: typeof c.healthy === 'boolean' ? c.healthy : null,
        source: c.source ?? null,
        lastFault: c.lastFault ?? null,
        tokenExpiresAt: c.tokenExpiresAt ?? null,
        fingerprint: c.fingerprint ?? null,
      };
    } catch {
      return { reachable: false, healthy: null, source: null, lastFault: null, tokenExpiresAt: null, fingerprint: null };
    }
  }
}
