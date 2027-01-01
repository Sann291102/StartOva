import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantService, loadDefinitions } from './assistant.service';

const previousDefs = process.env.STARTOVA_AI_DEFINITIONS;

afterEach(() => {
  if (previousDefs === undefined) delete process.env.STARTOVA_AI_DEFINITIONS;
  else process.env.STARTOVA_AI_DEFINITIONS = previousDefs;
});

function writeDefs(agents: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), 'startova-ai-'));
  const path = join(dir, 'definitions.json');
  writeFileSync(path, JSON.stringify({ agents }));
  process.env.STARTOVA_AI_DEFINITIONS = path;
  return path;
}

describe('loadDefinitions', () => {
  it('fails with a missing-file message when the roster is absent', () => {
    process.env.STARTOVA_AI_DEFINITIONS = join(tmpdir(), 'startova-ai-missing-definitions.json');
    expect(() => loadDefinitions()).toThrow(/agent definitions missing/);
  });

  it('loads only startova-ai agents', () => {
    writeDefs([
      { name: 'assistant-planner', system: 'startova-ai', description: 'plans' },
      { name: 'other', system: 'sentinel', description: 'nope' },
    ]);
    expect(loadDefinitions().map((a) => a.name)).toEqual(['assistant-planner']);
  });
});

describe('AssistantService health', () => {
  it('reports missing definitions and is not available', () => {
    process.env.STARTOVA_AI_DEFINITIONS = join(tmpdir(), 'startova-ai-missing-definitions.json');
    const svc = new AssistantService();
    expect(svc.isAvailable()).toBe(false);
    expect(svc.health()).toMatchObject({ ok: false, brain: 'missing-definitions', service: 'startova-ai' });
  });

  it('loads a roster and stays up when no LLM key is set', () => {
    writeDefs([{ name: 'assistant-planner', system: 'startova-ai', description: 'plans' }]);
    const svc = new AssistantService();
    expect(svc.isAvailable()).toBe(true);
    expect(svc.health().ok).toBe(true);
    expect(['ready', 'unconfigured']).toContain(svc.health().brain);
  });
});
