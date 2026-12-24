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
    ['dormant', ago(10), false, 'idle'],
    ['dormant', ago(40), false, 'silent'],
    ['dormant', null, false, 'silent'],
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
          expect(word, spec.id).toBe(gateOn ? 'silent' : 'off');
        }
      }
    }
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
