import { describe, expect, it } from 'vitest';
import { sanitizeBatch, sourcesForToken } from './telemetry-ingest.controller';

const T_SENTINEL = 's'.repeat(40);
const T_PY = 'p'.repeat(40);

describe('telemetry ingress authorization', () => {
  it('maps each configured token to the senders it may speak for', () => {
    const env = { SENTINEL_SERVICE_TOKEN: T_SENTINEL, SERVICE_TOKEN: T_SENTINEL, SENTINEL_PY_SERVICE_TOKEN: T_PY };
    expect([...sourcesForToken(T_SENTINEL, env)].sort()).toEqual(['sentinel', 'startova-ai']);
    expect([...sourcesForToken(T_PY, env)]).toEqual(['sentinel-py']);
  });

  it('refuses short, missing and unknown tokens, and short configured secrets', () => {
    expect(sourcesForToken(undefined, { SENTINEL_SERVICE_TOKEN: T_SENTINEL }).size).toBe(0);
    expect(sourcesForToken('short', { SENTINEL_SERVICE_TOKEN: 'short' }).size).toBe(0);
    expect(sourcesForToken('x'.repeat(40), { SENTINEL_SERVICE_TOKEN: T_SENTINEL }).size).toBe(0);
  });

  it('with every token set to the same value, a sender is still confined to the declared identities', () => {
    const env = { SENTINEL_SERVICE_TOKEN: T_SENTINEL, SERVICE_TOKEN: T_SENTINEL, SENTINEL_PY_SERVICE_TOKEN: T_SENTINEL };
    const allowed = sourcesForToken(T_SENTINEL, env);
    expect(allowed.has('api')).toBe(false);
    expect(allowed.has('autonomous')).toBe(false);
  });
});

describe('telemetry batch sanitising', () => {
  it('keeps only rows under the sender’s own system and components in its own process', () => {
    const { batch, rejected } = sanitizeBatch('sentinel', {
      instanceId: 'sentinel-1',
      runStarts: [
        { runId: 'r1', system: 'sentinel', trigger: 'observe', at: 1 },
        { runId: 'r2', system: 'autonomous', trigger: 'observe', at: 1 }, // spoof
      ],
      activity: [
        { id: '20fc4020-ca68-4fd7-bcad-dc98705924ee', runId: 'r1', system: 'sentinel', agent: 'emotion', state: 'thinking', at: 1 },
        { id: 123 as never, runId: 'r1', system: 'sentinel', agent: 'emotion', state: 'thinking', at: 2 }, // invalid non-string id
        { runId: 'r1', system: 'startova-ai', agent: 'assistant-planner', state: 'done', at: 1 }, // spoof
      ],
      heartbeats: [
        { componentId: 'sentinel.market-watch', status: 'ok', at: 1 },
        { componentId: 'api.autonomous-observer', status: 'ok', at: 1 }, // another process's component
        { componentId: 'sentinel.market-watch', status: 'great', at: 1 } as never, // bad status
      ],
    });
    expect(batch.runStarts.map((r) => r.runId)).toEqual(['r1']);
    expect(batch.activity).toHaveLength(1);
    expect(batch.activity[0]?.id).toBe('20fc4020-ca68-4fd7-bcad-dc98705924ee');
    expect(batch.heartbeats).toHaveLength(1);
    expect(rejected).toBe(5);
    expect(batch.source).toBe('sentinel');
  });

  it('files a pre-StartOva sender (tradew-ai) under the current ids', () => {
    const { batch, rejected } = sanitizeBatch('tradew-ai', {
      source: 'tradew-ai',
      runStarts: [{ runId: 'r1', system: 'tradew-ai', trigger: 'interpret', at: 1 }],
      activity: [{ runId: 'r1', system: 'tradew-ai', agent: 'assistant-planner', state: 'done', at: 1 }],
      heartbeats: [{ componentId: 'tradew-ai.assistant-planner', status: 'ok', at: 1 }],
    });
    expect(rejected).toBe(0);
    expect(batch.source).toBe('startova-ai');
    expect(batch.runStarts[0]?.system).toBe('startova-ai');
    expect(batch.activity[0]?.system).toBe('startova-ai');
    expect(batch.heartbeats[0]?.componentId).toBe('startova-ai.assistant-planner');
  });

  it('tolerates garbage without throwing', () => {
    const { batch } = sanitizeBatch('startova-ai', { runStarts: 'nope' as never, heartbeats: [null, 3] as never });
    expect(batch.runStarts).toEqual([]);
    expect(batch.heartbeats).toEqual([]);
  });
});
