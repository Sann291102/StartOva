import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateCompliance } from '../ai/compliance/compliance.rules';
import { ExecutionProfileService } from '../paper-execution/execution-profile.service';
import {
  AUTOPILOT_SELF_GRANT,
  AUTOPILOT_TERMS,
  AUTOPILOT_TERMS_VERSION,
  DEFAULT_MANDATE,
  MANDATE_BOUNDS,
  PASS_TEXT,
  autopilotEnabled,
  autopilotEntryBlock,
  autopilotProfileData,
  autopilotProfileName,
  isAutopilotProfile,
  mandateProblems,
  passWord,
} from '../paper-execution/paper-autopilot';
import { ZONE_AGENT } from '../paper-execution/zone-execution';
import { ZoneExecutionService } from '../paper-execution/zone-execution.service';
import { PaperAutopilotService } from './paper-autopilot.service';

const USER = '5d0c1f3e-0000-4000-8000-000000000001';

describe('paper autopilot rules (M5 phase 4)', () => {
  it('is off unless PAPER_AUTOPILOT is exactly "on"', () => {
    expect(autopilotEnabled({})).toBe(false);
    expect(autopilotEnabled({ PAPER_AUTOPILOT: 'true' })).toBe(false);
    expect(autopilotEnabled({ PAPER_AUTOPILOT: ' ON ' })).toBe(true);
  });

  it('recognises a customer autopilot profile only by every mark at once', () => {
    const p = { name: autopilotProfileName(USER), agent: ZONE_AGENT, accountScope: 'USER_PAPER', accountUserId: USER };
    expect(isAutopilotProfile(p)).toBe(true);
    expect(isAutopilotProfile({ ...p, accountUserId: 'someone-else' })).toBe(false);
    expect(isAutopilotProfile({ ...p, accountScope: 'SYSTEM_PAPER' })).toBe(false);
    expect(isAutopilotProfile({ ...p, agent: 'sentinel-alpha' })).toBe(false);
    expect(isAutopilotProfile({ ...p, name: 'zone-structure-nse-cash' })).toBe(false);
  });

  it('accepts the defaults and every bound, refuses anything outside or off-step', () => {
    expect(mandateProblems(DEFAULT_MANDATE)).toEqual([]);
    const lows = Object.fromEntries(Object.entries(MANDATE_BOUNDS).map(([k, b]) => [k, b.min])) as unknown as typeof DEFAULT_MANDATE;
    const highs = Object.fromEntries(Object.entries(MANDATE_BOUNDS).map(([k, b]) => [k, b.max])) as unknown as typeof DEFAULT_MANDATE;
    expect(mandateProblems(lows)).toEqual([]);
    expect(mandateProblems(highs)).toEqual([]);
    expect(mandateProblems({ ...DEFAULT_MANDATE, capitalAllocationPct: 50 })).toEqual(['capitalAllocationPct']);
    expect(mandateProblems({ ...DEFAULT_MANDATE, riskPerTradePct: 0.3 })).toEqual(['riskPerTradePct']);
    expect(mandateProblems({ ...DEFAULT_MANDATE, maxLossPerDay: Number.NaN })).toEqual(['maxLossPerDay']);
    expect(mandateProblems({ ...DEFAULT_MANDATE, maxOpenPositions: 4 })).toEqual(['maxOpenPositions']);
  });

  it('builds a PAPER, intraday, zone-agent profile on the customer\'s own account', () => {
    const d = autopilotProfileData(USER, { ...DEFAULT_MANDATE, capitalAllocationPct: 20, maxOpenPositions: 3 });
    expect(d).toMatchObject({ agent: ZONE_AGENT, environment: 'PAPER', accountScope: 'USER_PAPER', accountUserId: USER, productType: 'MIS', squareOffMinute: 910 });
    expect(d.rewardPerTradePct).toBe(d.riskPerTradePct * 3);
    expect(d.maxPortfolioExposurePct).toBe(60);
    expect(autopilotProfileData(USER, DEFAULT_MANDATE).maxPortfolioExposurePct).toBe(10);
  });

  it('blocks entries while the switch is off, without Intelligence, or without the current agreement', () => {
    const access = { allowed: true, reason: 'sentinel' };
    expect(autopilotEntryBlock({ enabled: false, access, consentCurrent: true })).toMatch(/PAPER_AUTOPILOT/);
    expect(autopilotEntryBlock({ enabled: true, access: { allowed: false, reason: 'addon_required' }, consentCurrent: true })).toMatch(/addon_required/);
    expect(autopilotEntryBlock({ enabled: true, access, consentCurrent: false })).toMatch(/has not agreed to the current autopilot terms/);
    // Owner decision 2026-12-30: Intelligence access is enough, there is no add-on to buy.
    expect(autopilotEntryBlock({ enabled: true, access, consentCurrent: true })).toBeNull();
  });

  it('describes a pass in fixed words only', () => {
    expect(passWord('ran', false)).toBe('paused');
    expect(passWord(null, true)).toBe('not_running');
    expect(passWord('market-closed', true)).toBe('off_hours');
    expect(passWord('refused', true)).toBe('stopped_today');
    for (const t of Object.values(PASS_TEXT)) expect(t).not.toMatch(/\d[\d,]*\.\d{2}|₹/);
  });

  it('the terms and status words pass the compliance gate (no instruction to trade)', () => {
    for (const t of [...AUTOPILOT_TERMS, ...Object.values(PASS_TEXT)]) {
      const v = evaluateCompliance(t);
      expect(v.decision, `${t} -> ${JSON.stringify(v.findings)}`).toBe('allow');
    }
  });
});

describe('zone executor entry gate for autopilot profiles', () => {
  afterEach(() => vi.unstubAllEnvs());

  function zone(access?: { decide: (id: string) => Promise<{ allowed: boolean; reason: string; agents?: boolean }> }, grantedBy: string | null = AUTOPILOT_SELF_GRANT) {
    const none = {} as never;
    const findUnique = vi.fn(async (_: { where: { id: string } }) => ({ agentPaperTradingGrantedBy: grantedBy }));
    const svc = new ZoneExecutionService({ user: { findUnique } } as never, none, none, none, none, none, none, access as never);
    return Object.assign(svc, { findUnique });
  }
  const autopilot = { name: autopilotProfileName(USER), agent: ZONE_AGENT, accountScope: 'USER_PAPER', accountUserId: USER };
  const operator = { name: 'zone-structure-nse-cash', agent: ZONE_AGENT, accountScope: 'SYSTEM_PAPER', accountUserId: 'sys' };

  function platformOn() {
    vi.stubEnv('ZONE_PAPER_EXECUTION', 'on');
    vi.stubEnv('PAPER_EXECUTION_ENABLED', 'true');
    vi.stubEnv('SQUARE_OFF_SWEEP_ENABLED', 'true');
  }

  it('leaves operator profiles exactly as before', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'off');
    expect((await zone().entryGate(operator)).allowed).toBe(true);
  });

  it('refuses autopilot entries while PAPER_AUTOPILOT is off, whatever the access', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'off');
    const decide = vi.fn(async () => ({ allowed: true, reason: 'sentinel', agents: true }));
    const g = await zone({ decide }).entryGate(autopilot);
    expect(g.allowed).toBe(false);
    expect(g.reason).toMatch(/PAPER_AUTOPILOT/);
  });

  it('re-reads access on every pass and refuses without it', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'on');
    const decide = vi.fn(async () => ({ allowed: false, reason: 'addon_required' }));
    expect((await zone({ decide }).entryGate(autopilot)).allowed).toBe(false);
    expect(decide).toHaveBeenCalledWith(USER);
  });

  it('opens no new trade once Gold has ended and only Basic is left', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'on');
    const decide = vi.fn(async () => ({ allowed: true, reason: 'addon_plan', agents: false }));
    const g = await zone({ decide }).entryGate(autopilot);
    expect(g.allowed).toBe(false);
    expect(g.reason).toMatch(/gold_required/);
  });

  it('fails closed when the access check is missing or throws', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'on');
    expect((await zone().entryGate(autopilot)).allowed).toBe(false);
    const boom = vi.fn(async () => {
      throw new Error('db down');
    });
    expect((await zone({ decide: boom }).entryGate(autopilot)).allowed).toBe(false);
  });

  it('refuses new entries until the customer has agreed to the current terms, read from their own row', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'on');
    const decide = vi.fn(async () => ({ allowed: true, reason: 'sentinel', agents: true }));
    for (const grantedBy of ['customer:self (autopilot-terms-v1)', 'operator:ops', null]) {
      const z = zone({ decide }, grantedBy);
      const g = await z.entryGate(autopilot);
      expect(g.allowed, String(grantedBy)).toBe(false);
      expect(g.reason).toMatch(/current autopilot terms/);
      expect(z.findUnique.mock.calls[0]![0]!.where).toEqual({ id: USER });
    }
  });

  it('allows autopilot entries with the switch on, Intelligence access, the agreement and the platform open', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'on');
    const decide = vi.fn(async () => ({ allowed: true, reason: 'sentinel', agents: true }));
    expect(await zone({ decide }).entryGate(autopilot)).toMatchObject({ allowed: true });
    vi.stubEnv('ZONE_PAPER_EXECUTION', 'off');
    expect((await zone({ decide }).entryGate(autopilot)).allowed).toBe(false);
  });
});

/**
 * The customer's own steps. Only the edges are stand-ins (the database rows, the
 * access decision and the account check); the rules under test are the service's.
 */
describe('a customer turns the autopilot on with Intelligence alone (owner decision 2026-12-30)', () => {
  function harness(opts: { allowed?: boolean; agents?: boolean; grantedBy?: string | null; enabled?: boolean } = {}) {
    const user = { agentPaperTradingEnabledAt: opts.grantedBy ? new Date('2026-12-25T04:00:00Z') : null, agentPaperTradingGrantedBy: opts.grantedBy ?? null };
    let profile: Record<string, unknown> | null = opts.enabled === undefined ? null : { id: 'p1', enabled: opts.enabled, accountUserId: USER, agent: ZONE_AGENT, ...DEFAULT_MANDATE };
    const executionProfile = {
      findUnique: async () => profile,
      upsert: async (a: { create: Record<string, unknown>; update: Record<string, unknown> }) => (profile = profile ? { ...profile, ...a.update } : { id: 'p1', ...a.create }),
      update: async (a: { data: Record<string, unknown> }) => (profile = { ...profile, ...a.data }),
    };
    const prisma = {
      user: { findUnique: async () => user },
      executionProfile,
      executionPosition: { count: async () => 0 },
      auditEvent: { create: async () => ({}) },
      $transaction: async (work: unknown) => (typeof work === 'function' ? work(prisma) : Promise.all(work as Promise<unknown>[])),
    };
    const accounts = {
      setAgentPaperTrading: async (_id: string, on: boolean, by: string) => {
        user.agentPaperTradingEnabledAt = on ? new Date() : null;
        user.agentPaperTradingGrantedBy = on ? by : null;
      },
      authorize: async () => ({ authorized: user.agentPaperTradingEnabledAt !== null, reason: null }),
    };
    // No add-on question exists any more: a service that still asked for one would fail here.
    const access = { decide: async () => (opts.allowed === false ? { allowed: false, reason: 'no_sentinel', agents: false } : { allowed: true, reason: 'sentinel', agents: opts.agents !== false }) };
    const svc = new PaperAutopilotService(prisma as never, access as never, accounts as never, { state: () => null } as never);
    return { svc, user, running: () => profile?.enabled === true };
  }

  it('agree, set limits, start, pause and withdraw all work, in that order', async () => {
    const h = harness();
    await expect(h.svc.setMandate(USER, DEFAULT_MANDATE)).rejects.toBeInstanceOf(ConflictException);
    await expect(h.svc.start(USER)).rejects.toBeInstanceOf(ConflictException);
    expect((await h.svc.consent(USER, AUTOPILOT_TERMS_VERSION)).consent).toMatchObject({ given: true, current: true });
    expect(h.user.agentPaperTradingGrantedBy).toBe(AUTOPILOT_SELF_GRANT);
    await expect(h.svc.start(USER)).rejects.toThrow('Set your limits first.');
    expect(await h.svc.setMandate(USER, DEFAULT_MANDATE)).toMatchObject({ running: false, mandate: DEFAULT_MANDATE });
    expect((await h.svc.start(USER)).running).toBe(true);
    await h.svc.pause(USER);
    expect(h.running()).toBe(false);
    await h.svc.start(USER);
    await h.svc.withdraw(USER);
    expect(h.running()).toBe(false);
    expect(h.user.agentPaperTradingGrantedBy).toBeNull();
  });

  it('the status no longer mentions an add-on', async () => {
    expect(JSON.stringify(await harness().svc.status(USER))).not.toMatch(/add-?on/i);
  });

  it('without Intelligence nothing can be switched on, but pause and withdraw still work', async () => {
    const h = harness({ allowed: false, grantedBy: AUTOPILOT_SELF_GRANT, enabled: true });
    await expect(h.svc.consent(USER, AUTOPILOT_TERMS_VERSION)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.svc.setMandate(USER, DEFAULT_MANDATE)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(h.svc.start(USER)).rejects.toBeInstanceOf(ForbiddenException);
    await h.svc.withdraw(USER);
    expect(h.running()).toBe(false);
  });

  it('with Basic nothing can be switched on, but pause and withdraw still work', async () => {
    const h = harness({ agents: false, grantedBy: AUTOPILOT_SELF_GRANT, enabled: true });
    expect((await h.svc.status(USER)).access).toMatchObject({ allowed: false, reason: 'gold_required' });
    for (const refused of [h.svc.consent(USER, AUTOPILOT_TERMS_VERSION), h.svc.setMandate(USER, DEFAULT_MANDATE), h.svc.start(USER)]) {
      expect((await refused.catch((e) => e)).getResponse()).toMatchObject({ reason: 'gold_required' });
    }
    await h.svc.pause(USER);
    expect(h.running()).toBe(false);
    await h.svc.withdraw(USER);
    expect(h.user.agentPaperTradingGrantedBy).toBeNull();
  });

  it('an agreement to the earlier terms is not the current one, and has to be given again', async () => {
    expect(AUTOPILOT_TERMS_VERSION).toBe('autopilot-terms-v2');
    const h = harness({ grantedBy: 'customer:self (autopilot-terms-v1)', enabled: false });
    expect((await h.svc.status(USER)).consent).toMatchObject({ given: true, current: false });
    await expect(h.svc.start(USER)).rejects.toBeInstanceOf(ConflictException);
    await expect(h.svc.consent(USER, 'autopilot-terms-v1')).rejects.toBeInstanceOf(ConflictException);
    await h.svc.consent(USER, AUTOPILOT_TERMS_VERSION);
    expect((await h.svc.start(USER)).running).toBe(true);
  });
});

describe('paper autopilot boundaries', () => {
  const DIR = __dirname;
  const sources = readdirSync(DIR)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))
    .map((f) => ({ file: f, text: readFileSync(join(DIR, f), 'utf8') }));
  const imports = (t: string) => [...t.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);

  it('never imports a broker, the order service or the live feed', () => {
    const offenders = sources.flatMap((s) =>
      imports(s.text).filter((m) => /(^|\/)(broker|sim|connections|trader-ceo|autonomous|sentinel)(\/|$)|order\.service/.test(m)).map((m) => `${s.file} -> ${m}`),
    );
    expect(offenders).toEqual([]);
    for (const s of sources) expect(s.text, s.file).not.toMatch(/placeOrder|fetch\(/);
  });

  it('every route is signed-in; only pause and withdraw work with the switch off', () => {
    const c = sources.find((s) => s.file === 'paper-autopilot.controller.ts')!.text;
    expect(c).toMatch(/@UseGuards\(AuthGuard\)\s*@Controller\('paper-autopilot'\)/);
    const routes = [...c.matchAll(/@(Get|Post|Put|Patch|Delete)\('?([^')]*)'?\)\s*((?:@\w+\([^)]*\)\s*)*)/g)].map((m) => ({ route: `${m[1]} ${m[2]}`, gated: /PaperAutopilotOnGuard/.test(m[3]) }));
    expect(routes).toEqual([
      { route: 'Get ', gated: true },
      { route: 'Post consent', gated: true },
      { route: 'Put limits', gated: true },
      { route: 'Post start', gated: true },
      { route: 'Post pause', gated: false },
      { route: 'Post withdraw', gated: false },
    ]);
    // The user is always the session's, never a body or path field.
    expect(c).not.toMatch(/@Param\(|userId\s*[:=]\s*body/);
  });

  it('the paper execution enum still has PAPER as its only environment', () => {
    const schema = readFileSync(join(DIR, '..', '..', '..', '..', 'packages', 'database', 'prisma', 'schema.prisma'), 'utf8');
    const block = schema.match(/enum ExecutionEnvironment \{([^}]*)\}/)![1];
    expect(block.replace(/\/\/.*$/gm, '').split(/\s+/).filter(Boolean)).toEqual(['PAPER']);
  });

  it('the operator console cannot create a profile in the customers\' reserved name space', async () => {
    const svc = new ExecutionProfileService({} as never, {} as never);
    await expect(
      svc.upsert({ name: 'Autopilot-someone', agent: ZONE_AGENT, symbol: 'NSE_FNO_STOCKS', accountUserId: USER, accountScope: 'USER_PAPER' }, 'op'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
