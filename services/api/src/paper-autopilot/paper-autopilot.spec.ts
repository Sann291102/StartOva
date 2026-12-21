import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { evaluateCompliance } from '../ai/compliance/compliance.rules';
import { ExecutionProfileService } from '../paper-execution/execution-profile.service';
import {
  AUTOPILOT_TERMS,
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

  it('blocks entries while the switch is off or the customer has no access', () => {
    expect(autopilotEntryBlock({ enabled: false, access: { allowed: true, reason: 'sentinel' }, addon: true })).toMatch(/PAPER_AUTOPILOT/);
    expect(autopilotEntryBlock({ enabled: true, access: { allowed: false, reason: 'addon_required' }, addon: true })).toMatch(/addon_required/);
    // Owner pricing 2026-12-22: Intelligence access alone is not enough; the paid add-on is needed too.
    expect(autopilotEntryBlock({ enabled: true, access: { allowed: true, reason: 'sentinel' }, addon: false })).toMatch(/Autonomous Paper Trading add-on/);
    expect(autopilotEntryBlock({ enabled: true, access: { allowed: true, reason: 'sentinel' }, addon: true })).toBeNull();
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

  function zone(access?: { decide: (id: string) => Promise<{ allowed: boolean; reason: string }>; hasAutopilotAddon?: (id: string) => Promise<boolean> }) {
    const none = {} as never;
    return new ZoneExecutionService(none, none, none, none, none, none, none, access as never);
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
    const decide = vi.fn(async () => ({ allowed: true, reason: 'sentinel' }));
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

  it('fails closed when the access check is missing or throws', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'on');
    expect((await zone().entryGate(autopilot)).allowed).toBe(false);
    const boom = vi.fn(async () => {
      throw new Error('db down');
    });
    expect((await zone({ decide: boom }).entryGate(autopilot)).allowed).toBe(false);
  });

  it('refuses autopilot entries without the paid add-on, even with Intelligence access', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'on');
    const decide = vi.fn(async () => ({ allowed: true, reason: 'sentinel' }));
    const hasAutopilotAddon = vi.fn(async () => false);
    const g = await zone({ decide, hasAutopilotAddon }).entryGate(autopilot);
    expect(g.allowed).toBe(false);
    expect(g.reason).toMatch(/Autonomous Paper Trading add-on/);
    expect(hasAutopilotAddon).toHaveBeenCalledWith(USER);
  });

  it('allows autopilot entries only with the switch on, access, the add-on, and the platform open', async () => {
    platformOn();
    vi.stubEnv('PAPER_AUTOPILOT', 'on');
    const decide = vi.fn(async () => ({ allowed: true, reason: 'sentinel' }));
    const hasAutopilotAddon = vi.fn(async () => true);
    expect((await zone({ decide, hasAutopilotAddon }).entryGate(autopilot)).allowed).toBe(true);
    vi.stubEnv('ZONE_PAPER_EXECUTION', 'off');
    expect((await zone({ decide, hasAutopilotAddon }).entryGate(autopilot)).allowed).toBe(false);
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
