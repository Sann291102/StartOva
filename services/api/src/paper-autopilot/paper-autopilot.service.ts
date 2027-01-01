import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { ExecutionPositionState } from '@prisma/client';
import { ExecutionAccountService } from '../paper-execution/execution-account.service';
import { istParts } from '../paper-execution/execution-identity';
import {
  AUTOPILOT_SELF_GRANT,
  AUTOPILOT_TERMS,
  AUTOPILOT_TERMS_VERSION,
  DEFAULT_MANDATE,
  MANDATE_BOUNDS,
  PASS_TEXT,
  autopilotProfileData,
  autopilotProfileName,
  mandateProblems,
  passWord,
  type AutopilotMandate,
} from '../paper-execution/paper-autopilot';
import { ZONE_AGENT } from '../paper-execution/zone-execution';
import { ZoneExecutionService, zoneEntriesAllowed } from '../paper-execution/zone-execution.service';
import { PrismaService } from '../prisma/prisma.service';
import { ACCESS_TEXT, AGENTS_TEXT } from '../workstation/intelligence-access';
import { IntelligenceAccessService } from '../workstation/intelligence-access.service';

function num(v: unknown): number {
  return Number(v);
}

/**
 * The customer's paper autopilot (M5 phase 4), part of StartOva Intelligence
 * (owner decision 2026-12-30: no add-on): their own consent, their own
 * limits, start and pause, and a status in fixed words.
 *
 * Every read and write is for the caller's own user id, from the verified
 * session, never from the request. The only profile it touches is
 * `autopilot-<that id>`, bound to that same account. It never shows a symbol,
 * a price, a level or a paper result: the customer's paper portfolio is where
 * their own account is shown, and showing the agent's trades here waits on the
 * owner's compliance check.
 */
@Injectable()
export class PaperAutopilotService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: IntelligenceAccessService,
    private readonly accounts: ExecutionAccountService,
    private readonly zone: ZoneExecutionService,
  ) {}

  private profile(userId: string) {
    return this.prisma.executionProfile.findUnique({
      where: { name: autopilotProfileName(userId) },
      select: {
        id: true, enabled: true, accountUserId: true,
        capitalAllocationPct: true, riskPerTradePct: true, maxOpenPositions: true, maxOrdersPerDay: true, maxLossPerDay: true,
      },
    });
  }

  private async consentOf(userId: string) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { agentPaperTradingEnabledAt: true, agentPaperTradingGrantedBy: true },
    });
    const at = u?.agentPaperTradingEnabledAt ?? null;
    return { given: at !== null, at: at?.toISOString() ?? null, current: at !== null && u?.agentPaperTradingGrantedBy === AUTOPILOT_SELF_GRANT };
  }

  private async requireAccess(userId: string) {
    const d = await this.access.decide(userId);
    if (!d.allowed) throw new ForbiddenException({ message: 'No access to StartOva Intelligence', reason: d.reason, detail: ACCESS_TEXT[d.reason] });
    if (!d.agents) throw new ForbiddenException({ message: 'The agents are not open for this account', reason: 'gold_required', detail: AGENTS_TEXT });
  }

  async status(userId: string, now: Date = new Date()) {
    const [decision, consent, profile] = await Promise.all([
      this.access.decide(userId, now),
      this.consentOf(userId),
      this.profile(userId),
    ]);
    const dayStart = new Date(`${istParts(now).dayKey}T00:00:00+05:30`);
    const [openedToday, openNow] = profile
      ? await Promise.all([
          this.prisma.executionPosition.count({ where: { profileId: profile.id, entryAt: { gte: dayStart } } }),
          this.prisma.executionPosition.count({ where: { profileId: profile.id, state: { in: [ExecutionPositionState.OPEN, ExecutionPositionState.EXITING] } } }),
        ])
      : [0, 0];
    const pass = profile ? this.zone.state(profile.id) : null;
    const word = passWord(pass?.result.outcome ?? null, !!profile?.enabled);
    return {
      available: true as const,
      paperOnly: true as const,
      terms: { version: AUTOPILOT_TERMS_VERSION, text: AUTOPILOT_TERMS },
      // One answer for the panel: Intelligence, and a plan that opens the agents.
      access: decision.allowed && !decision.agents ? { allowed: false, reason: 'gold_required' as const, text: AGENTS_TEXT } : { allowed: decision.allowed, reason: decision.reason, text: ACCESS_TEXT[decision.reason] },
      consent,
      mandate: profile
        ? {
            capitalAllocationPct: num(profile.capitalAllocationPct),
            riskPerTradePct: num(profile.riskPerTradePct),
            maxOpenPositions: profile.maxOpenPositions,
            maxOrdersPerDay: profile.maxOrdersPerDay,
            maxLossPerDay: num(profile.maxLossPerDay),
          }
        : null,
      defaults: DEFAULT_MANDATE,
      bounds: MANDATE_BOUNDS,
      running: !!profile?.enabled,
      // Whether StartOva's agents are taking new paper trades at all right now.
      platformOpen: zoneEntriesAllowed().allowed,
      pass: { word, text: PASS_TEXT[word], at: pass?.at ?? null },
      today: { paperTradesOpened: openedToday, openPaperTrades: openNow },
    };
  }

  /** The customer's own consent, against the current terms. Written by the one audited writer of the column. */
  async consent(userId: string, termsVersion: string) {
    if (termsVersion !== AUTOPILOT_TERMS_VERSION) {
      throw new ConflictException({ message: 'The terms changed. Read them again before agreeing.', termsVersion: AUTOPILOT_TERMS_VERSION });
    }
    await this.requireAccess(userId);
    await this.accounts.setAgentPaperTrading(userId, true, AUTOPILOT_SELF_GRANT);
    return this.status(userId);
  }

  /** Withdraw consent: pauses the autopilot first. Open paper trades stay managed and are closed by the agent. */
  async withdraw(userId: string) {
    await this.pause(userId);
    const consent = await this.consentOf(userId);
    if (consent.given) await this.accounts.setAgentPaperTrading(userId, false, AUTOPILOT_SELF_GRANT);
    return { withdrawn: true };
  }

  async setMandate(userId: string, m: AutopilotMandate) {
    const problems = mandateProblems(m);
    if (problems.length) throw new BadRequestException({ message: 'Some limits are outside what the autopilot allows.', fields: problems, bounds: MANDATE_BOUNDS });
    await this.requireAccess(userId);
    const consent = await this.consentOf(userId);
    if (!consent.current) throw new ConflictException('Agree to the autopilot terms before setting limits.');
    const name = autopilotProfileName(userId);
    const data = autopilotProfileData(userId, m);
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.executionProfile.findUnique({ where: { name }, select: { id: true, accountUserId: true, agent: true } });
      if (existing && (existing.accountUserId !== userId || existing.agent !== ZONE_AGENT)) {
        // Never rebind: a name collision with another account is refused outright.
        throw new ConflictException('This autopilot profile is bound to another account.');
      }
      // Created paused; an update never changes whether it is running.
      await tx.executionProfile.upsert({ where: { name }, create: { name, enabled: false, ...data }, update: data });
      await tx.auditEvent.create({ data: { userId, eventType: 'paper-autopilot.limits.saved', metadata: { ...m, profileName: name } } });
    });
    return this.status(userId);
  }

  async start(userId: string) {
    await this.requireAccess(userId);
    const [consent, profile] = await Promise.all([this.consentOf(userId), this.profile(userId)]);
    if (!consent.current) throw new ConflictException('Agree to the autopilot terms first.');
    if (!profile) throw new ConflictException('Set your limits first.');
    const auth = await this.accounts.authorize({ environment: 'PAPER', accountScope: 'USER_PAPER', accountUserId: userId, symbol: 'NSE_FNO_STOCKS', agent: ZONE_AGENT }, { allowedSymbols: ['NSE_FNO_STOCKS'], allowedAgents: [ZONE_AGENT] });
    if (!auth.authorized) throw new ConflictException(auth.reason ?? 'Your paper account cannot be used by the autopilot.');
    await this.setRunning(userId, profile.id, true);
    return this.status(userId);
  }

  /** Always allowed, even without access or with the feature off: it only ever stops new paper trades. */
  async pause(userId: string) {
    const profile = await this.profile(userId);
    if (profile?.enabled) await this.setRunning(userId, profile.id, false);
    return { running: false };
  }

  private async setRunning(userId: string, profileId: string, enabled: boolean) {
    await this.prisma.$transaction([
      this.prisma.executionProfile.update({ where: { id: profileId }, data: { enabled } }),
      this.prisma.auditEvent.create({ data: { userId, eventType: enabled ? 'paper-autopilot.started' : 'paper-autopilot.paused', metadata: { profileId } } }),
    ]);
  }
}
