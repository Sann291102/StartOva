import { COMPONENTS } from '@startova/ai-core';
import { describe, expect, it } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import { WorkstationService } from '../workstation/workstation.service';
import { agentWord, type AgentWord } from './agent-word';
import { deriveStatus, type ComponentEvidence, type ComponentStatus } from './component-status';
import type { RegistryService } from './registry.service';

const NOW = new Date('2026-12-23T06:00:00Z'); // a Wednesday, 11:30 IST
const SUNDAY = new Date('2026-12-20T06:00:00Z');
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const NONE: ComponentEvidence = { heartbeats: [], activity: null, runs: null, lease: null, perceptor: null };

describe('the word an agent gets', () => {
  it.each<[ComponentStatus, Date | null, boolean, AgentWord]>([
    ['disabled', ago(0), true, 'off'],
    ['running', ago(0), true, 'working'],
    ['running', ago(0), false, 'idle'],
    ['active', ago(0), false, 'idle'],
    ['degraded', ago(0), false, 'idle'],
    ['failing', ago(0), false, 'failed'],
    ['stale', ago(2), false, 'late'],
    ['dormant', ago(10), false, 'offline'],
    // A long weekend: the last run is older than a day, and nothing was due since.
    ['dormant', ago(40), false, 'offline'],
    ['dormant', null, false, 'offline'],
    ['dormant', ago(0), true, 'working'],
    ['idle', ago(40), false, 'silent'],
    ['lease-only', null, false, 'silent'],
    ['not-reporting', null, false, 'silent'],
  ])('%s, last work %s, in work %s: %s', (status, lastWorkAt, inWork, word) => {
    expect(agentWord({ status, lastWorkAt }, inWork, NOW)).toBe(word);
  });

  it('no registered part that reported nothing is ever working or online, open market or closed', () => {
    for (const now of [NOW, SUNDAY]) {
      for (const spec of COMPONENTS) {
        for (const gateOn of [true, false]) {
          const word = agentWord(deriveStatus(spec, NONE, gateOn, now), false, now);
          const asleep = now === SUNDAY && spec.sessionBound;
          expect(word, spec.id).toBe(!gateOn ? 'off' : asleep ? 'offline' : 'silent');
        }
      }
    }
  });
});

describe('the agents of the market pass, by the clock of the exchange', () => {
  const pass = COMPONENTS.filter((c) => c.telemetry.system === 'intelligence');
  const word = (iso: string, hoursAgo: number, state = 'done') => {
    const now = new Date(iso);
    const lastAt = new Date(now.getTime() - hoursAgo * 3_600_000);
    const activity = { count24h: 5, errors24h: state === 'error' ? 1 : 0, lastAt, lastState: state, lastDetail: null };
    return new Set(pass.map((spec) => agentWord(deriveStatus(spec, { ...NONE, activity }, true, now), false, now)));
  };

  it.each([
    ['a holiday on a weekday', '2026-12-25T11:00:00+05:30', 19.5],
    ['a quarter of an hour after the close', '2026-12-24T15:50:00+05:30', 0.4],
    ['the evening', '2026-12-24T20:00:00+05:30', 4.5],
    ['before the open', '2026-12-24T09:05:00+05:30', 17.5],
  ])('%s: offline, not late', (_when, iso, hours) => {
    expect(pass.length).toBeGreaterThan(5);
    expect(word(iso, hours)).toEqual(new Set(['offline']));
  });

  it('is still late when a run is missing while the market is open', () => {
    expect(word('2026-12-24T11:00:00+05:30', 1)).toEqual(new Set(['late']));
  });

  it('a last run that failed is still told in the evening', () => {
    expect(word('2026-12-24T20:00:00+05:30', 4.5, 'error')).toEqual(new Set(['failed']));
  });
});

describe('the customer roster', () => {
  const nothing = { agentActivity: { groupBy: async () => [], findMany: async () => [] } } as unknown as PrismaService;

  it('shows the registry word, and says so when nothing is known', async () => {
    const registry = { agentWords: async () => new Map([['intelligence|zone-detector', { word: 'off', runs24h: 3, errors24h: 1 }]]) } as unknown as RegistryService;
    const agents = await new WorkstationService(nothing, registry).agents('me');
    expect(agents.find((a) => a.name === 'zone-detector')).toMatchObject({ word: 'off', wordLabel: 'Switched off', runs24h: 3, errors24h: 1 });
    expect(agents.filter((a) => a.name !== 'zone-detector').every((a) => a.word === 'silent')).toBe(true);
  });
});
