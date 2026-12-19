import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { PatternRecognitionService } from '../../brain/pattern-recognition.service';
import { MarketIntelligenceService } from '../../intelligence/market-intelligence.service';
import { StrategyEngineService } from '../../intelligence/strategy-engine.service';
import { StrategyLifecycleService } from '../../strategy/strategy-lifecycle.service';
import { SI_CONFIG, loadSentinelIntelligenceConfig } from '../si.config';
import { MarketWatchService } from './market-watch.service';

describe('Sentinel PatternRecognitionService NestJS DI wiring', () => {
  it('injects PatternRecognitionService into MarketWatchService and StrategyLifecycleService when registered', async () => {
    const recordOccurrence = vi.fn().mockResolvedValue(undefined);
    const fakePatterns = { recordOccurrence };

    @Module({
      providers: [
        { provide: SI_CONFIG, useValue: loadSentinelIntelligenceConfig({ SI_WATCH_ENABLED: 'false' }) },
        { provide: MarketIntelligenceService, useValue: { snapshot: vi.fn() } },
        { provide: StrategyEngineService, useValue: { scan: vi.fn().mockReturnValue([]) } },
        { provide: PatternRecognitionService, useValue: fakePatterns },
        MarketWatchService,
        StrategyLifecycleService,
      ],
    })
    class TestModule {}

    const ctx = await NestFactory.createApplicationContext(TestModule, { logger: false });
    try {
      const watch = ctx.get(MarketWatchService);
      const lifecycle = ctx.get(StrategyLifecycleService);

      expect(watch.status().recording).toBe(true);
      expect((watch as unknown as { patterns: unknown }).patterns).toBe(fakePatterns);
      expect((lifecycle as unknown as { patterns: unknown }).patterns).toBe(fakePatterns);
    } finally {
      await ctx.close();
    }
  });

  it('gracefully leaves patterns null/undefined when optional provider is absent', async () => {
    @Module({
      providers: [
        { provide: SI_CONFIG, useValue: loadSentinelIntelligenceConfig({ SI_WATCH_ENABLED: 'false' }) },
        { provide: MarketIntelligenceService, useValue: { snapshot: vi.fn() } },
        { provide: StrategyEngineService, useValue: { scan: vi.fn().mockReturnValue([]) } },
        MarketWatchService,
        StrategyLifecycleService,
      ],
    })
    class StandaloneTestModule {}

    const ctx = await NestFactory.createApplicationContext(StandaloneTestModule, { logger: false });
    try {
      const watch = ctx.get(MarketWatchService);
      const lifecycle = ctx.get(StrategyLifecycleService);

      expect(watch.status().recording).toBe(false);
      expect((lifecycle as unknown as { patterns: unknown }).patterns ?? null).toBeNull();
    } finally {
      await ctx.close();
    }
  });
});
