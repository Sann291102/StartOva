import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ACCESS_TEXT,
  AGENTS,
  INTELLIGENCE_ADDON,
  SENTINEL,
  accessGate,
  decideAccess,
  decideAgents,
  expiryProblem,
  type AccessDecision,
  type AccessGate,
} from './intelligence-access';

/** Admin overrides and audit rows shown per user, newest first. */
const HISTORY_ROWS = 50;

export interface AdminAccessView {
  user: { id: string; email: string };
  decision: AccessDecision & { text: string };
  /** Every admin grant and revoke for this user, newest first (expired ones included). */
  history: Array<{ granted: boolean; reason: string; grantedBy: string; expiresAt: string | null; createdAt: string; inForce: boolean }>;
}

/**
 * M5 phase 3: the Intelligence access decision, and the admin grant / revoke.
 *
 * Reads only the caller's own rows (or, for the admin routes, the one user an
 * admin named). Grants and revokes are append-only EntitlementOverride rows,
 * the store the entitlement system already uses, so the newest unexpired one
 * wins and every earlier one stays as history. Each also writes an AuditEvent
 * naming the admin, in the same transaction.
 */
@Injectable()
export class IntelligenceAccessService implements OnModuleInit {
  private readonly logger = new Logger(IntelligenceAccessService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
  ) {}

  onModuleInit(): void {
    const gate = this.gate();
    if (gate.mode === 'misconfigured') {
      // Loud, and safe: a misconfigured gate behaves as off, so nobody loses access.
      this.logger.error(
        `INTELLIGENCE_ADDON_GATE=on but the cutoff is unusable (${gate.problem}); the add-on gate stays OFF and access follows the sentinel capability. Set INTELLIGENCE_ADDON_CUTOFF to a past ISO instant, e.g. 2026-12-21T00:00:00+05:30.`,
      );
    } else if (gate.mode === 'on') {
      this.logger.log(`Intelligence add-on gate ON; Sentinel subscribers from before ${gate.cutoff.toISOString()} keep access.`);
    }
  }

  gate(now: Date = new Date()): AccessGate {
    return accessGate(process.env, now);
  }

  async decide(userId: string, now: Date = new Date()): Promise<AccessDecision> {
    const gate = this.gate(now);
    const override = await this.prisma.entitlementOverride.findFirst({
      where: { userId, capability: INTELLIGENCE_ADDON, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      orderBy: { createdAt: 'desc' },
      select: { granted: true, expiresAt: true },
    });
    if (override) {
      const d = decideAccess(gate, { override, sentinelNow: false, addonPlan: false, sentinelBeforeCutoff: false });
      return { ...d, agents: decideAgents(d, { agentsPlan: false, sentinelOverride: false }) };
    }

    const [sentinel, addon, agents] = await Promise.all([SENTINEL, INTELLIGENCE_ADDON, AGENTS].map((c) => this.entitlements.check(userId, c)));
    // An add-on override was handled above, so an allowed add-on check here is a plan grant.
    const addonPlan = addon.allowed;
    let sentinelBeforeCutoff = false;
    if (gate.mode === 'on' && sentinel.allowed && !addonPlan) {
      sentinelBeforeCutoff = await this.heldSentinelBefore(userId, gate.cutoff);
    }
    const d = decideAccess(gate, { override: null, sentinelNow: sentinel.allowed, addonPlan, sentinelBeforeCutoff });
    return { ...d, agents: decideAgents(d, { agentsPlan: agents.allowed, sentinelOverride: sentinel.allowed && sentinel.reason === 'override' }) };
  }

  /** A subscription to a plan granting Sentinel, or an admin Sentinel grant, created before the cutoff. */
  private async heldSentinelBefore(userId: string, cutoff: Date): Promise<boolean> {
    const sub = await this.prisma.subscription.findFirst({
      where: { userId, createdAt: { lt: cutoff }, plan: { grants: { some: { capability: SENTINEL } } } },
      select: { id: true },
    });
    if (sub) return true;
    const grant = await this.prisma.entitlementOverride.findFirst({
      where: { userId, capability: SENTINEL, granted: true, createdAt: { lt: cutoff } },
      select: { id: true },
    });
    return !!grant;
  }

  /** The caller's own decision, for the screen's locked view. */
  async mine(userId: string) {
    const d = await this.decide(userId);
    // `included`: nothing of the three plans is to be bought, the person has it all without a pass.
    return { ...d, included: d.allowed && (await this.entitlements.hasFullIntelligence(userId)), text: ACCESS_TEXT[d.reason], checkout: 'not_available' as const };
  }

  // ------------------------------------------------------------------ admin

  private async userByEmail(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.trim().toLowerCase() }, select: { id: true, email: true } });
    if (!user) throw new NotFoundException('No user with that email.');
    return user;
  }

  async adminView(email: string): Promise<AdminAccessView> {
    const user = await this.userByEmail(email);
    const now = new Date();
    const [d, rows] = await Promise.all([
      this.decide(user.id, now),
      this.prisma.entitlementOverride.findMany({
        where: { userId: user.id, capability: INTELLIGENCE_ADDON },
        orderBy: { createdAt: 'desc' },
        take: HISTORY_ROWS,
        select: { granted: true, reason: true, grantedBy: true, expiresAt: true, createdAt: true },
      }),
    ]);
    const live = rows.find((r) => !r.expiresAt || r.expiresAt > now);
    return {
      user,
      decision: { ...d, text: ACCESS_TEXT[d.reason] },
      history: rows.map((r) => ({
        granted: r.granted,
        reason: r.reason,
        grantedBy: r.grantedBy,
        expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
        createdAt: r.createdAt.toISOString(),
        inForce: r === live,
      })),
    };
  }

  /**
   * Grant (true) or revoke (false) Intelligence for one user until `expiresAt`.
   * A reason and an expiry are required; the override and its audit row are
   * written together or not at all.
   */
  async adminSet(input: { email: string; granted: boolean; reason: string; expiresAt: Date; actor: { id: string; email: string | null } }): Promise<AdminAccessView> {
    const problem = expiryProblem(input.expiresAt);
    if (problem === 'in_past') throw new BadRequestException('The expiry date must be in the future.');
    if (problem === 'too_far') throw new BadRequestException('The expiry date can be at most 400 days ahead.');
    const user = await this.userByEmail(input.email);
    const reason = input.reason.trim();
    await this.prisma.$transaction([
      this.prisma.entitlementOverride.create({
        data: {
          userId: user.id,
          capability: INTELLIGENCE_ADDON,
          granted: input.granted,
          reason,
          grantedBy: input.actor.email ? `${input.actor.id} (${input.actor.email})` : input.actor.id,
          expiresAt: input.expiresAt,
        },
      }),
      // userId is the subject: the actor may be an operator account, which is not a User.
      this.prisma.auditEvent.create({
        data: {
          userId: user.id,
          eventType: input.granted ? 'intelligence.access.granted' : 'intelligence.access.revoked',
          metadata: { capability: INTELLIGENCE_ADDON, reason, expiresAt: input.expiresAt.toISOString(), actor: input.actor.id, actorEmail: input.actor.email },
        },
      }),
    ]);
    return this.adminView(user.email);
  }
}
