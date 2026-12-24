import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { AccountService } from '../../account/account.service';
import { AuthService } from '../../auth/auth.service';
import { LESSONS } from '../../learning/curriculum';
import { LearningQualityService } from '../../learning/v2/learning-quality.service';
import { ExecutionControlService } from '../../paper-execution/execution-control.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RegistryService } from '../../registry/registry.service';
import { ADMIN_ACTION } from '../operator/admin-action.interceptor';
import { OPERATOR_ROLES, mayDo, rightsOf, type AdminActor, type OperatorRight, type OperatorRole } from '../operator/operator-rights';

const DAY = 86_400_000;
export const CUSTOMER_GROUPS = ['all', 'free', 'paying', 'ending', 'new'] as const;
export type CustomerGroup = (typeof CUSTOMER_GROUPS)[number];
export const AUDIT_GROUPS = ['all', 'operators', 'billing', 'signin'] as const;
export type AuditGroup = (typeof AUDIT_GROUPS)[number];
export const PAGE = 50;

/** What an audit row belongs to, by the beginning of its name. */
const GROUP_PREFIXES: Record<Exclude<AuditGroup, 'all'>, readonly string[]> = {
  operators: ['admin.', 'account.', 'intelligence.access.', 'execution.', 'autonomous.', 'paper-autopilot.', 'billing.admin.'],
  billing: ['billing.'],
  signin: ['user.login', 'session.', 'user.signup', 'user.password', 'user.google', 'user.phone', 'user.links'],
};
const REFUSED = ['user.login.failure', 'user.login.locked', 'session.refresh.failure', 'session.refresh.reused'];

export interface AttentionItem {
  kind: 'service_down' | 'entries_halted' | 'webhook_failed' | 'payment_disputed' | 'question_flagged' | 'not_known';
  tone: 'down' | 'amber';
  text: string;
  count: number;
  since: string | null;
  right: OperatorRight;
}

/** What the console needs beside the reads that were there: people, what needs somebody, and who did what. */
@Injectable()
export class ConsoleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly account: AccountService,
    private readonly auth: AuthService,
    private readonly quality: LearningQualityService,
    private readonly control: ExecutionControlService,
    private readonly registry: RegistryService,
  ) {}

  me(actor: AdminActor) {
    return { id: actor.id, email: actor.email, role: actor.role, rights: rightsOf(actor.role) };
  }

  // ------------------------------------------------------------- operators

  async operators() {
    const rows = await this.prisma.operatorAccount.findMany({ orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, email: true, name: true, role: true, disabledAt: true, lastSeenAt: true, createdAt: true } });
    return { operators: rows, roles: OPERATOR_ROLES.map((role) => ({ role, rights: rightsOf(role) })) };
  }

  /** One lock for all of them, so that two owners cannot take the right from each other in the same moment. */
  async setOperator(id: string, change: { role?: OperatorRole; enabled?: boolean }, actor: AdminActor) {
    if (actor.id === `operator:${id}`) throw new BadRequestException('Another owner has to change your own account.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('operator-accounts'))`;
      const row = await tx.operatorAccount.findUnique({ where: { id }, select: { role: true, disabledAt: true } });
      if (!row) throw new NotFoundException('No operator has this number.');
      const open = change.enabled ?? !row.disabledAt;
      const role = change.role ?? row.role;
      const wasOwner = row.role === 'owner' && !row.disabledAt;
      if (wasOwner && !(open && role === 'owner') && (await tx.operatorAccount.count({ where: { role: 'owner', disabledAt: null, id: { not: id } } })) === 0) {
        throw new BadRequestException('This is the last owner. Make somebody else an owner first.');
      }
      return tx.operatorAccount.update({
        where: { id },
        data: { role, disabledAt: open ? null : (row.disabledAt ?? new Date()) },
        select: { id: true, email: true, role: true, disabledAt: true },
      });
    });
  }

  // ------------------------------------------------------------- customers

  async customers(params: { q?: string; group: CustomerGroup; page: number }, now = new Date()) {
    const live: Prisma.SubscriptionWhereInput = { status: { in: ['ACTIVE', 'TRIALING', 'PAST_DUE', 'GRACE'] }, plan: { code: { not: 'free' } }, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] };
    const groups: Record<CustomerGroup, Prisma.UserWhereInput> = {
      all: {},
      free: { subscriptions: { none: live } },
      paying: { subscriptions: { some: { ...live, billingProvider: 'stripe' } } },
      ending: { subscriptions: { some: { ...live, OR: [{ expiresAt: { gt: now, lt: new Date(now.getTime() + 7 * DAY) } }] } } },
      new: { createdAt: { gte: new Date(now.getTime() - 7 * DAY) } },
    };
    const where: Prisma.UserWhereInput = { AND: [groups[params.group], params.q ? { email: { contains: params.q.trim(), mode: 'insensitive' } } : {}] };
    const [total, rows] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: params.page * PAGE,
        take: PAGE,
        // Named one by one, never the whole row: the password hash is on it.
        select: {
          id: true, email: true, country: true, experienceLevel: true, isAdmin: true, createdAt: true, suspendedAt: true, emailVerifiedAt: true,
          _count: { select: { orders: true, trades: true } },
          subscriptions: { where: live, orderBy: { startedAt: 'desc' }, take: 5, select: { expiresAt: true, plan: { select: { code: true, name: true } } } },
        },
      }),
    ]);
    return {
      total,
      page: params.page,
      pageSize: PAGE,
      customers: rows.map(({ _count, subscriptions, ...u }) => ({ ...u, orders: _count.orders, trades: _count.trades, plans: subscriptions.map((s) => ({ code: s.plan.code, name: s.plan.name, until: s.expiresAt })) })),
    };
  }

  /**
   * Everything about one customer on one page. Their positions, prices and lists
   * are not here: support needs counts, not what somebody trades. That it was
   * opened, and by whom, is written down first.
   */
  async customer(id: string, actor: AdminActor) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true, email: true, country: true, experienceLevel: true, isAdmin: true, createdAt: true, emailVerifiedAt: true, suspendedAt: true, suspendedReason: true, passwordHash: true, googleId: true, phone: true } });
    if (!user) throw new NotFoundException('No customer has this number.');
    await this.prisma.auditEvent.create({ data: { eventType: 'admin.customer_opened', metadata: { operatorId: actor.id, operatorEmail: actor.email, role: actor.role, customerId: id } } });

    const now = new Date();
    const [overview, sessions, lastSignIn, orders, trades, wallet, profiles, lessons, answers, events, actions] = await Promise.all([
      this.account.overview(id, now),
      this.prisma.refreshToken.count({ where: { userId: id, revokedAt: null, expiresAt: { gt: now } } }),
      this.prisma.auditEvent.findFirst({ where: { userId: id, eventType: 'user.login.success' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
      this.prisma.order.count({ where: { userId: id } }),
      this.prisma.trade.count({ where: { userId: id } }),
      this.prisma.paperWallet.findUnique({ where: { userId: id }, select: { resetAt: true } }),
      this.prisma.executionProfile.count({ where: { accountUserId: id } }),
      this.prisma.learningLessonCompletion.count({ where: { userId: id } }),
      this.prisma.learningAnswer.groupBy({ by: ['correct'], where: { userId: id }, _count: { _all: true } }),
      this.prisma.auditEvent.findMany({ where: { userId: id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, eventType: true, createdAt: true } }),
      this.prisma.auditEvent.findMany({ where: { eventType: ADMIN_ACTION, OR: [{ metadata: { path: ['asked', 'id'], equals: id } }, { metadata: { path: ['asked', 'email'], equals: user.email } }] }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, createdAt: true, metadata: true } }),
    ]);
    const answered = answers.reduce((n, a) => n + a._count._all, 0);
    const right = answers.find((a) => a.correct)?._count._all ?? 0;
    return {
      account: {
        id: user.id, email: user.email, country: user.country, experienceLevel: user.experienceLevel, isAdmin: user.isAdmin, createdAt: user.createdAt,
        emailVerified: Boolean(user.emailVerifiedAt), suspendedAt: user.suspendedAt, suspendedReason: user.suspendedReason,
        // That there is a way in, never what it is.
        signIn: { password: Boolean(user.passwordHash), google: Boolean(user.googleId), phone: Boolean(user.phone) },
        sessions, lastSignInAt: lastSignIn?.createdAt ?? null,
      },
      plans: [...overview.current, ...overview.addOns].map((s) => ({ code: s.planCode, name: s.plan, state: s.state, source: s.source, until: s.expiresAt, renewal: s.renewal })),
      payments: overview.payments.slice(0, 20).map(({ hostedInvoiceUrl: _link, ...p }) => p),
      paper: { orders, trades, agentProfiles: profiles, lastResetAt: wallet?.resetAt ?? null },
      learning: { lessonsRead: lessons, lessons: LESSONS.length, answered, accuracy: answered > 0 ? right / answered : null },
      events,
      actions,
    };
  }

  /** An account with admin rights is for the owner only: nobody below them ends its sessions. */
  private async emailOf(id: string, actor: AdminActor): Promise<string> {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { email: true, isAdmin: true } });
    if (!user) throw new NotFoundException('No customer has this number.');
    if (user.isAdmin && !mayDo(actor.role, 'accounts')) throw new ForbiddenException('This account has admin rights. Only an owner can do this.');
    return user.email;
  }

  /** The codes and links go to the person only. What the service hands back on a developer's machine stays here. */
  async sendVerification(id: string, actor: AdminActor) {
    await this.auth.resendVerification(await this.emailOf(id, actor));
    return { ok: true };
  }
  async sendPasswordReset(id: string, actor: AdminActor) {
    await this.auth.requestPasswordReset(await this.emailOf(id, actor));
    return { ok: true };
  }
  async signOutEverywhere(id: string, actor: AdminActor) {
    await this.emailOf(id, actor);
    return this.auth.revokeOtherSessions(id);
  }

  // ------------------------------------------------------------- audit

  private auditWhere(p: { group: AuditGroup; eventType?: string; q?: string; hours: number; before?: Date }): Prisma.AuditEventWhereInput {
    const q = p.q?.trim();
    const and: Prisma.AuditEventWhereInput[] = [{ createdAt: { gte: new Date(Date.now() - p.hours * 3_600_000), ...(p.before ? { lt: p.before } : {}) } }];
    if (p.group !== 'all') and.push({ OR: GROUP_PREFIXES[p.group].map((beginning) => ({ eventType: { startsWith: beginning } })) });
    if (p.eventType) and.push({ eventType: p.eventType });
    if (q) and.push({ OR: [{ user: { email: { contains: q, mode: 'insensitive' } } }, { ip: { startsWith: q } }, { metadata: { path: ['operatorEmail'], string_contains: q.toLowerCase() } }] });
    return { AND: and };
  }

  async audit(p: { group: AuditGroup; eventType?: string; q?: string; hours: number; before?: Date }) {
    const rows = await this.prisma.auditEvent.findMany({ where: this.auditWhere(p), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100, include: { user: { select: { email: true } } } });
    return { rows, more: rows.length === 100 };
  }

  /** The figures over a whole window. Apart from the rows, because the rows are read much more often. */
  async auditTotals(hours: number) {
    const since = new Date(Date.now() - hours * 3_600_000);
    const [kinds, [people]] = await Promise.all([
      this.prisma.auditEvent.groupBy({ by: ['eventType'], where: { createdAt: { gte: since } }, _count: { _all: true }, orderBy: { eventType: 'asc' } }),
      this.prisma.$queryRaw<Array<{ n: number }>>`SELECT COUNT(DISTINCT "userId")::int AS n FROM "AuditEvent" WHERE "createdAt" >= ${since}`,
    ]);
    const of = (names?: readonly string[]) => kinds.filter((k) => !names || names.includes(k.eventType)).reduce((n, k) => n + k._count._all, 0);
    return { totals: { events: of(), operators: of([ADMIN_ACTION]), refused: of(REFUSED), people: people?.n ?? 0 }, kinds: kinds.map((k) => ({ eventType: k.eventType, count: k._count._all })) };
  }

  async announcements() {
    const rows = await this.prisma.auditEvent.findMany({
      where: { eventType: ADMIN_ACTION, metadata: { path: ['action'], equals: 'POST /admin/notifications/broadcast' } },
      orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, createdAt: true, metadata: true },
    });
    return { announcements: rows };
  }

  // ------------------------------------------------------------- attention

  /** What waits for somebody. A part that cannot be read is said, never left out as if all were well. */
  async attention(actor: AdminActor): Promise<{ at: string; items: AttentionItem[] }> {
    const reads: Array<{ right: OperatorRight; name: string; read: () => Promise<AttentionItem[]> }> = [
      { right: 'look', name: 'The services', read: () => this.downServices() },
      { right: 'look', name: 'The emergency stop', read: () => this.halted() },
      { right: 'billing', name: 'The messages of Stripe', read: () => this.failedWebhooks() },
      { right: 'billing', name: 'Disputed payments', read: () => this.disputes() },
      { right: 'agents', name: 'The quiz questions', read: () => this.flaggedQuestions() },
    ];
    const found = await Promise.all(
      reads.filter((r) => mayDo(actor.role, r.right)).map((r) => r.read().catch((): AttentionItem[] => [{ kind: 'not_known', tone: 'amber', text: `${r.name} cannot be read right now`, count: 1, since: null, right: r.right }])),
    );
    return { at: new Date().toISOString(), items: found.flat().sort((a, b) => Number(b.tone === 'down') - Number(a.tone === 'down')) };
  }

  private async downServices(): Promise<AttentionItem[]> {
    const { processes } = await this.registry.snapshot();
    return processes.filter((p) => p.status === 'down').map((p) => ({ kind: 'service_down', tone: 'down', text: `${p.name} is not answering`, count: 1, since: null, right: 'look' }));
  }
  private async halted(): Promise<AttentionItem[]> {
    const state = await this.control.state();
    return state.entriesHalted ? [{ kind: 'entries_halted', tone: 'amber', text: 'New paper entries are halted', count: 1, since: state.haltedAt, right: 'look' }] : [];
  }
  private async failedWebhooks(): Promise<AttentionItem[]> {
    const where = { status: 'failed' };
    const [count, oldest] = await Promise.all([this.prisma.stripeWebhookEvent.count({ where }), this.prisma.stripeWebhookEvent.findFirst({ where, orderBy: { receivedAt: 'asc' }, select: { receivedAt: true } })]);
    return count > 0 ? [{ kind: 'webhook_failed', tone: 'amber', text: count === 1 ? 'A payment message failed' : `${count} payment messages failed`, count, since: oldest?.receivedAt.toISOString() ?? null, right: 'billing' }] : [];
  }
  private async disputes(): Promise<AttentionItem[]> {
    const where = { status: 'disputed' as const };
    const [count, oldest] = await Promise.all([this.prisma.billingOrder.count({ where }), this.prisma.billingOrder.findFirst({ where, orderBy: { updatedAt: 'asc' }, select: { updatedAt: true } })]);
    return count > 0 ? [{ kind: 'payment_disputed', tone: 'amber', text: count === 1 ? 'A payment is disputed' : `${count} payments are disputed`, count, since: oldest?.updatedAt.toISOString() ?? null, right: 'billing' }] : [];
  }
  private async flaggedQuestions(): Promise<AttentionItem[]> {
    const count = await this.quality.toLookAt();
    return count > 0 ? [{ kind: 'question_flagged', tone: 'amber', text: count === 1 ? 'A quiz question to look at' : `${count} quiz questions to look at`, count, since: null, right: 'agents' }] : [];
  }
}
