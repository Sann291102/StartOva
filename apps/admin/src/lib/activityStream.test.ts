import { describe, expect, it } from 'vitest';
import {
  activityEntryKey,
  entryFromHistoricalActivity,
  entryFromLiveActivity,
  entryFromRun,
  mergeStreamEntries,
} from './activityStream';

describe('activityStream deduplication and identity', () => {
  it('assigns distinct keys to two distinct events emitted in the same millisecond by the same agent', () => {
    // Reproduces the real collision from SentinelOrchestratorService.runObservation:
    // two concurrent `market-technical` calls starting at the same millisecond.
    const at = 1797290571417;
    const runId = 'd6fd7aa0-debb-4250-a8d6-0ebb71352b9a';

    const first = entryFromLiveActivity({
      id: '20fc4020-ca68-4fd7-bcad-dc98705924ee',
      runId,
      system: 'sentinel',
      agent: 'market-technical',
      state: 'thinking',
      detail: 'reading option legs at the money — NIFTY',
      at,
    });
    const second = entryFromLiveActivity({
      id: 'c3b6549b-4405-4d41-a29f-7cf9b5a0ad90',
      runId,
      system: 'sentinel',
      agent: 'market-technical',
      state: 'thinking',
      detail: 'scanning structure — EMA / RSI / VWAP / CPR',
      at,
    });

    const merged = mergeStreamEntries([], [first, second], 60);
    expect(merged).toHaveLength(2);
    expect(new Set(merged.map((e) => e.key)).size).toBe(2);
    expect(merged.map((e) => e.detail)).toEqual([
      'reading option legs at the money — NIFTY',
      'scanning structure — EMA / RSI / VWAP / CPR',
    ]);
  });

  it('keeps distinct same-ms events separate even without canonical ids when payload differs', () => {
    const at = 1797290571417;
    const runId = 'd6fd7aa0-debb-4250-a8d6-0ebb71352b9a';

    const a = entryFromLiveActivity({
      runId,
      system: 'sentinel',
      agent: 'market-technical',
      state: 'thinking',
      detail: 'reading option legs at the money — NIFTY',
      at,
    });
    const b = entryFromLiveActivity({
      runId,
      system: 'sentinel',
      agent: 'market-technical',
      state: 'thinking',
      detail: 'scanning structure — EMA / RSI / VWAP / CPR',
      at,
    });

    expect(a.key).not.toBe(b.key);
    expect(mergeStreamEntries([], [a, b], 60)).toHaveLength(2);
  });

  it('deduplicates exact copies of the same SSE event', () => {
    const frame = {
      id: '20fc4020-ca68-4fd7-bcad-dc98705924ee',
      runId: 'r1',
      system: 'sentinel' as const,
      agent: 'market-technical',
      state: 'thinking' as const,
      detail: 'scanning structure',
      at: 1797290571417,
    };

    const first = entryFromLiveActivity(frame);
    const replay = entryFromLiveActivity({ ...frame });
    const merged = mergeStreamEntries([first], [replay], 60);

    expect(merged).toHaveLength(1);
    expect(merged[0].key).toBe('act:20fc4020-ca68-4fd7-bcad-dc98705924ee');
  });

  it('merges historical DB rows and live SSE events sharing a canonical id without duplication', () => {
    const id = 'c3b6549b-4405-4d41-a29f-7cf9b5a0ad90';
    const atIso = '2026-12-14T23:22:51.417Z';
    const atMs = Date.parse(atIso);

    const historical = entryFromHistoricalActivity({
      id,
      runId: 'd6fd7aa0-debb-4250-a8d6-0ebb71352b9a',
      system: 'sentinel',
      agent: 'market-technical',
      state: 'thinking',
      peer: null,
      detail: 'scanning structure — EMA / RSI / VWAP / CPR',
      durationMs: null,
      createdAt: atIso,
    });
    const live = entryFromLiveActivity({
      id,
      runId: 'd6fd7aa0-debb-4250-a8d6-0ebb71352b9a',
      system: 'sentinel',
      agent: 'market-technical',
      state: 'thinking',
      detail: 'scanning structure — EMA / RSI / VWAP / CPR',
      at: atMs,
    });

    // Historical arrives first (initial seed), then live SSE arrives: upgrades to live.
    const afterLive = mergeStreamEntries([historical], [live], 60);
    expect(afterLive).toHaveLength(1);
    expect(afterLive[0].historical).toBeUndefined();

    // SSE reconnect re-seeds historical rows: existing live entry stays intact and does not duplicate.
    const afterReconnectSeed = mergeStreamEntries(afterLive, [historical], 60);
    expect(afterReconnectSeed).toHaveLength(1);
    expect(afterReconnectSeed[0].historical).toBeUndefined();
  });

  it('handles run lifecycle entries and keeps keys unique, newest-first, and bounded', () => {
    const runStart = entryFromRun({
      phase: 'start',
      runId: 'r1',
      system: 'sentinel',
      trigger: 'observe',
      symbol: 'NIFTY',
      at: 1000,
    });
    const act1 = entryFromLiveActivity({
      id: 'id-1',
      runId: 'r1',
      system: 'sentinel',
      agent: 'emotion',
      state: 'done',
      durationMs: 25,
      at: 2000,
    });
    const runEnd = entryFromRun({
      phase: 'end',
      runId: 'r1',
      system: 'sentinel',
      status: 'ok',
      durationMs: 500,
      at: 3000,
    });

    const merged = mergeStreamEntries([runStart, act1], [runStart, runEnd], 2);
    expect(merged).toHaveLength(2);
    expect(merged.map((e) => e.key)).toEqual(['run:r1:end', 'act:id-1']);
  });

  it('prefers canonical id key over fallback signature', () => {
    expect(
      activityEntryKey({
        id: 'abc-123',
        runId: 'r1',
        agent: 'emotion',
        at: 100,
        state: 'thinking',
      }),
    ).toBe('act:abc-123');
  });
});
