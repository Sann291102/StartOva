import { Injectable } from '@nestjs/common';
import { INSTITUTIONAL_RULES_VERSION, END_WORDS, indiaDay, type SetupEnd, type SetupStep } from '@startova/strategy-core';
import { agentName } from '../common/agent-names';
import { INSTITUTIONAL_AGENTS, INSTITUTIONAL_STOCKS } from '../paper-execution/institutional-execution';
import { InstitutionalExecutionService } from '../paper-execution/institutional-execution.service';
import { SetupsService } from '../paper-execution/setups.service';
import { PrismaService } from '../prisma/prisma.service';
import { InstitutionalMeasureService } from './institutional-measure.service';
import { InstitutionalProofService, type Proof } from './institutional-proof.service';
import { InstitutionalWatchService } from './institutional-watch.service';
import { institutionalOn } from './switches';

export type AgentWord = 'working' | 'waiting' | 'off' | 'attention';
export interface AgentCard { id: string; name: string; role: string; state: AgentWord; doing: string; facts: Array<{ label: string; value: string }> }

const TTL_MS = 3_000;
const MAX_SETUPS = 200;
const time = (d: Date | number) => new Date(new Date(d).getTime() + 330 * 60_000).toISOString().slice(11, 16);
const dayWords = (d: Date) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long' }).format(d);
const some = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

/**
 * The tab "Institutional Traders". Everybody with Intelligence sees the agents at
 * work and the steps of each setup, without a price of the agents, as on the rest
 * of that screen. Paper trades, their results and the numbers of the test are for
 * the owner's admin accounts.
 */
@Injectable()
export class InstitutionalViewService {
  private kept: { at: number; value: ReturnType<InstitutionalViewService['build']> } | null = null;

  constructor(
    private readonly prisma: PrismaService, private readonly watch: InstitutionalWatchService, private readonly measure: InstitutionalMeasureService,
    private readonly proof: InstitutionalProofService, private readonly traders: InstitutionalExecutionService, private readonly setups: SetupsService,
  ) {}

  async overview(userId: string) {
    if (!this.kept || Date.now() - this.kept.at > TTL_MS) this.kept = { at: Date.now(), value: this.build() };
    const [all, admin] = await Promise.all([this.kept.value.catch((err) => { this.kept = null; throw err; }), this.setups.isAdmin(userId)]);
    const { owner, setups, ...shared } = all;
    const prices = (s: SetupStep): SetupStep => { const { price: _p, top: _t, bottom: _b, ...rest } = s; return rest; };
    // Why the traders may or may not trade is the owner's business; everybody else reads what they do.
    const mode = shared.gate.allowed ? 'Trading on paper.' : 'Watching only, no trades.';
    const seen = admin ? shared : { ...shared, gate: { ...shared.gate, code: shared.gate.allowed ? 'open' : 'watch_only', text: mode }, agents: shared.agents.map((a) => (a.doing === shared.gate.text ? { ...a, doing: mode } : a)) };
    return {
      ...seen, admin,
      setups: setups.map(({ watch, levels, ...s }) => (admin ? { ...s, watch, levels } : { ...s, steps: s.steps.map(prices), watch: null, levels: null })),
      owner: admin ? owner : null,
    };
  }

  private async build() {
    const on = institutionalOn();
    const [snap, newest, gate, test, run, profiles, day] = await Promise.all([
      this.prisma.structureSnapshot.aggregate({ _max: { lastClosedAt: true, scannedAt: true }, _count: { _all: true } }),
      this.prisma.institutionalSetup.findFirst({ where: { ruleVersion: INSTITUTIONAL_RULES_VERSION }, orderBy: { sweepAt: 'desc' }, select: { sweepAt: true } }),
      this.traders.gate(), this.measure.latest(), this.measure.current(),
      this.prisma.executionProfile.findMany({ where: { agent: { in: [...INSTITUTIONAL_AGENTS] } }, select: { id: true, name: true, agent: true, enabled: true, accountScope: true } }),
      on ? this.proof.ofTheDay() : Promise.resolve([]),
    ]);
    // The newest trading day the scan has read; before the open that is the session before.
    const readDay = snap._max.lastClosedAt ?? newest?.sweepAt ?? null, from = readDay ? new Date(`${indiaDay(readDay.getTime())}T00:00:00+05:30`) : new Date();
    const profileIds = profiles.map((p) => p.id);
    const [rows, positions, past] = await Promise.all([
      this.prisma.institutionalSetup.findMany({ where: { ruleVersion: INSTITUTIONAL_RULES_VERSION, sweepAt: { gte: from } }, orderBy: { candleAt: 'desc' }, take: 1_000 }),
      profileIds.length ? this.prisma.executionPosition.findMany({ where: { profileId: { in: profileIds } }, orderBy: { entryAt: 'desc' }, take: 60, include: { intent: { select: { agent: true, bias: true, outcome: true } } } }) : [],
      this.prisma.institutionalSetup.groupBy({ by: ['watchResult'], where: { ruleVersion: INSTITUTIONAL_RULES_VERSION, watchResult: { in: ['target', 'stop', 'session_end'] } }, _count: { _all: true }, _sum: { watchR: true } }),
    ]);

    const rank: Record<string, number> = { returned: 0, waiting_return: 1, moved: 2, swept: 3, ended: 4 };
    const list = [...rows].sort((a, b) => rank[a.state] - rank[b.state] || b.candleAt.getTime() - a.candleAt.getTime()).slice(0, MAX_SETUPS).map((r) => ({
      id: r.id, symbol: r.symbol, kind: r.kind as 'STOCK' | 'INDEX', side: r.side as 'long' | 'short', state: r.state,
      ended: r.endedReason ? END_WORDS[r.endedReason as SetupEnd] ?? null : null, sweepAt: r.sweepAt.toISOString(), candleAt: r.candleAt.toISOString(), returnedAt: r.returnedAt?.toISOString() ?? null,
      stepsDone: r.stepsDone, steps: r.steps as unknown as SetupStep[], proof: (r.proof as unknown as Proof | null) ?? null,
      levels: r.levels, watch: r.watchResult ? { result: r.watchResult, r: num(r.watchR), plan: r.watchPlan } : null,
    }));
    const count = (state: string) => rows.filter((r) => r.state === state).length;
    const counts = { swept: count('swept'), moved: count('moved'), waiting: count('waiting_return'), returned: count('returned'), ended: count('ended') };

    const open = positions.filter((p) => p.state !== 'CLOSED');
    const read = snap._max.lastClosedAt, following = counts.swept + counts.moved + counts.waiting, fresh = rows.filter((r) => r.proof).length;
    const off = 'Switched off on this server.';
    const agents: AgentCard[] = [
      {
        id: 'institutional-watcher', name: 'Institutional Watcher', role: 'Follows the steps of a setup on every F&O stock and the main indices.',
        state: !on ? 'off' : !read ? 'waiting' : 'working', doing: !on ? off : !read ? 'Waiting for the first closed candle.' : following > 0 ? `Following ${some(following, 'setup')}, ${counts.waiting} of them waiting for the return.` : 'No setup is open on the newest candle.',
        facts: [{ label: 'Newest candle', value: read ? `${dayWords(read)}, ${time(read)}` : 'None yet' }, { label: 'Symbols', value: String(snap._count._all) }, { label: 'Sweeps that day', value: String(rows.length) }],
      },
      {
        id: 'institutional-analyst', name: 'Institutional Analyst', role: 'Reads FII and DII, open interest and the footprint beside each setup.',
        state: !on ? 'off' : day.some((d) => d.available) || fresh > 0 ? 'working' : 'attention', doing: !on ? off : day.some((d) => d.available) ? `Day figures of ${day.find((d) => d.available)!.asOf ?? 'the last session'}. ${some(fresh, 'setup')} with readings.` : `The exchange has not answered with the figures of the day.${fresh > 0 ? ` ${some(fresh, 'setup')} with other readings.` : ''}`,
        facts: day.map((d) => ({ label: d.label, value: d.available ? d.asOf ?? 'Read' : 'Not available' })),
      },
      {
        id: 'institutional-tester', name: 'Institutional Tester', role: 'Tests the rules on the last 90 days of every stock, with all costs.',
        state: !on ? 'off' : run?.status === 'running' ? 'working' : run?.status === 'failed' && !test ? 'attention' : 'waiting',
        doing: !on ? off : run?.status === 'running' ? `Testing: ${run.read} of ${run.symbols} stocks read.` : test ? `${test.passed ? 'The rules passed' : 'The rules did not pass'} on ${dayWords(test.finishedAt)}. The next test comes a week later.` : run?.status === 'failed' ? `The last test stopped: ${run.error ?? 'no reason was kept'}` : 'The first test starts when the market is closed.',
        facts: [],
      },
      ...INSTITUTIONAL_AGENTS.map((id): AgentCard => {
        const own = profiles.filter((p) => p.agent === id), pass = own.map((p) => this.traders.lastPass(p.id)).find((x) => x) ?? null, holds = open.filter((p) => p.intent.agent === id).length;
        const armed = own.some((p) => p.enabled);
        const doing = !on ? off : holds > 0 ? `Managing ${some(holds, 'paper position')}.` : !gate.allowed ? gate.text : own.length === 0 ? 'Not set up yet: it has no paper account.' : !armed ? 'Not armed.' : pass?.text ?? 'Waiting for its first pass.';
        return {
          id, name: agentName(id), role: id === INSTITUTIONAL_STOCKS ? 'Trades stocks on paper, long and short, at the first return to the block.' : 'Buys calls and puts on paper when an index or stock returns to its block.',
          state: !on ? 'off' : holds > 0 ? 'working' : gate.allowed && armed ? (pass?.state === 'ready' ? 'working' : 'waiting') : 'waiting', doing,
          facts: [{ label: 'Mode', value: gate.allowed && armed ? 'Paper trading' : 'Watching' }],
        };
      }),
    ];

    const sum = past.reduce((s, p) => ({ n: s.n + p._count._all, r: s.r + (num(p._sum.watchR) ?? 0) }), { n: 0, r: 0 });
    return {
      status: on ? ('ok' as const) : ('off' as const), at: new Date().toISOString(), rulesVersion: INSTITUTIONAL_RULES_VERSION, day: readDay ? indiaDay(readDay.getTime()) : null,
      gate: { allowed: gate.allowed, code: gate.code, text: gate.text }, agents, counts, more: Math.max(0, rows.length - list.length), dayReadings: day, setups: list,
      owner: {
        trades: positions.map((p) => ({
          intentId: p.intentId, agent: agentName(p.intent.agent), symbol: p.symbol, contract: p.contractSymbol, side: p.intent.bias === 'bearish' ? ('short' as const) : ('long' as const), state: p.state, quantity: p.initialQuantity ?? p.quantity,
          entry: num(p.entryPrice), entryAt: p.entryAt.toISOString(), now: num(p.lastPrice), exit: p.intent.outcome?.exitAt ? num(p.intent.outcome.exitPrice) : null, exitAt: p.intent.outcome?.exitAt?.toISOString() ?? null,
          exitReason: p.intent.outcome?.exitAt ? p.intent.outcome.exitReason : null, result: p.intent.outcome?.exitAt ? num(p.intent.outcome.realizedPnl) : num(p.unrealizedPnl),
        })),
        test: test ? { ...test.report, finishedAt: test.finishedAt.toISOString(), symbols: test.symbols, read: test.read } : null,
        watched: { trades: sum.n, averageR: sum.n ? sum.r / sum.n : null },
      },
    };
  }
}
export type InstitutionalOverview = Awaited<ReturnType<InstitutionalViewService['overview']>>;
