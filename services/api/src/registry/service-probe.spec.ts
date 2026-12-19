import { describe, expect, it } from 'vitest';
import { PROCESSES } from '@startova/ai-core';
import { probeUrl, reportedState, shouldProbe } from './service-probe.service';

const proc = (id: string) => PROCESSES.find((p) => p.id === id)!;

describe('service probe targets', () => {
  it('uses the configured URL first, including taking the first origin from comma-separated origin lists', () => {
    expect(probeUrl(proc('sentinel'), { SENTINEL_SERVICE_URL: 'http://sentinel:4010/' })).toBe('http://sentinel:4010/health');
    expect(probeUrl(proc('web'), { FRONTEND_URL: 'http://localhost:3000,https://example.trycloudflare.com/' })).toBe('http://localhost:3000/');
  });

  it('falls back to loopback on the local stack, honouring a port override', () => {
    expect(probeUrl(proc('sentinel-py'), {})).toBe('http://127.0.0.1:4011/health');
    expect(probeUrl(proc('live-feed'), { DHAN_LIVE_PORT: '4700' })).toBe('http://127.0.0.1:4700/health');
  });

  it('never guesses loopback in production, where it would be the API’s own container', () => {
    expect(probeUrl(proc('startova-ai'), { NODE_ENV: 'production' })).toBeNull();
    expect(probeUrl(proc('startova-ai'), { NODE_ENV: 'production', STARTOVA_AI_SERVICE_URL: 'http://startova-ai:4020' })).toBe('http://startova-ai:4020/health');
    expect(probeUrl(proc('startova-ai'), { NODE_ENV: 'production', SERVICE_PROBE_LOOPBACK: 'true' })).toBe('http://127.0.0.1:4020/health');
  });

  it('still reads the pre-StartOva env names, with the new name winning', () => {
    expect(probeUrl(proc('startova-ai'), { NODE_ENV: 'production', TRADEW_AI_SERVICE_URL: 'http://old-ai:4020' })).toBe('http://old-ai:4020/health');
    expect(
      probeUrl(proc('startova-ai'), { NODE_ENV: 'production', STARTOVA_AI_SERVICE_URL: 'http://new-ai:4020', TRADEW_AI_SERVICE_URL: 'http://old-ai:4020' }),
    ).toBe('http://new-ai:4020/health');
    expect(probeUrl(proc('startova-ai'), { TRADEW_AI_PORT: '4999' })).toBe('http://127.0.0.1:4999/health');
    expect(probeUrl(proc('startova-ai'), { STARTOVA_AI_PORT: '4888', TRADEW_AI_PORT: '4999' })).toBe('http://127.0.0.1:4888/health');
  });

  it('has no probe for a process without a health path', () => {
    expect(probeUrl(proc('postgres'), {})).toBeNull();
  });
});


describe('reportedState', () => {
  it('keeps the bridge feed state and distribution, drops everything else, and bounds the size', () => {
    const body = {
      status: 'degraded',
      reason: 'last tick 90 s ago during an open session',
      feedStatus: 'connected',
      lastTickAgeMs: 90_000,
      ticksLastMinute: 0,
      marketOpen: true,
      credential: { healthy: true, source: 'file', lastFault: null, token: 'never-kept' },
      distribution: { since: '2026-12-11T03:30:00.000Z', consumers: [{ consumer: 'api', requests: 3 }] },
      secret: 'x',
    };
    const r = reportedState(body)!;
    expect(r).toEqual({
      marketOpen: true,
      feedStatus: 'connected',
      lastTickAgeMs: 90_000,
      ticksLastMinute: 0,
      credential: { healthy: true, lastFault: null },
      distribution: { since: '2026-12-11T03:30:00.000Z', consumers: [{ consumer: 'api', requests: 3 }] },
    });
    expect(JSON.stringify(r)).not.toContain('never-kept');
    const huge = reportedState({ feedStatus: 'connected', distribution: { consumers: Array.from({ length: 20 }, () => ({ pad: 'x'.repeat(2_000) })) } })!;
    expect(huge.distribution).toBeUndefined();
    expect(reportedState({ status: 'ok' })).toBeUndefined();
    expect(reportedState(null)).toBeUndefined();
  });
});

describe('shouldProbe', () => {
  const byId = (id: string) => PROCESSES.find((p) => p.id === id)!;

  it('does not probe a manually started service by default (no permanent red)', () => {
    expect(shouldProbe(byId('market-data-ingestor'), {})).toBe(false);
    expect(shouldProbe(byId('company-data'), {})).toBe(false);
  });

  it('probes it once it is deliberately configured', () => {
    expect(shouldProbe(byId('company-data'), { COMPANY_DATA_URL: 'http://127.0.0.1:4030' })).toBe(true);
    expect(shouldProbe(byId('market-data-ingestor'), { SERVICE_PROBE_INCLUDE: 'market-data-ingestor' })).toBe(true);
  });

  it('always probes the services this stack starts', () => {
    for (const id of ['sentinel', 'sentinel-py', 'startova-ai', 'live-feed', 'web', 'admin']) {
      expect(shouldProbe(byId(id), {})).toBe(true);
    }
  });
});
