import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** What an access token says about its person. `sv` is missing in tokens from before session versions. */
export interface TokenClaims {
  sub: string;
  sv?: number;
}
interface State {
  /** False for an account that is suspended or gone. */
  open: boolean;
  version: number;
  readAt: number;
}

/** The longest a server goes on with what it read. A suspension works everywhere within this time. */
export const STATE_MS = 30_000;
/** People remembered at once. A cache only: what falls out is read again. */
const MOST = 20_000;

/**
 * Whether an access token still counts. The token itself cannot say that its
 * account was suspended, or that the password was changed, after it was made.
 *
 * Kept per process on purpose: losing it costs one read, and another server
 * learns of a change when its own copy is `STATE_MS` old.
 */
@Injectable()
export class AccountStateService {
  private readonly known = new Map<string, State>();
  /** Counts what was forgotten, so that a read begun before a change is not kept after it. */
  private changes = 0;

  constructor(private readonly prisma: PrismaService) {}

  async accepts(claims: TokenClaims, now = Date.now()): Promise<boolean> {
    const version = claims.sv ?? 0;
    let state = await this.stateOf(claims.sub, now);
    // A token newer than what is remembered: another server changed the account just now.
    if (version > state.version) {
      this.forget(claims.sub);
      state = await this.stateOf(claims.sub, now);
    }
    return state.open && version === state.version;
  }

  /** Call after a change, so that this server does not go on with the old state. */
  forget(userId: string): void {
    this.changes += 1;
    this.known.delete(userId);
  }

  private async stateOf(userId: string, now: number): Promise<State> {
    const kept = this.known.get(userId);
    if (kept && now - kept.readAt < STATE_MS) return kept;
    const before = this.changes;
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { suspendedAt: true, sessionVersion: true } });
    const state: State = { open: !!user && !user.suspendedAt, version: user?.sessionVersion ?? 0, readAt: now };
    if (this.changes !== before) return state;
    this.known.delete(userId);
    if (this.known.size >= MOST) this.known.delete(this.known.keys().next().value as string);
    this.known.set(userId, state);
    return state;
  }
}
