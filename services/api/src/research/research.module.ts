import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EntitlementsModule } from '../entitlements/entitlements.module';
import { NseModule } from '../nse/nse.module';
import { ResearchController } from './research.controller';
import { ResearchService } from './research.service';
import { ResearchCacheService } from './research-cache.service';
import { ResearchAnalysisService } from './research-analysis.service';
import { ResearchTechnicalsService } from './research-technicals.service';
import { ResearchOptionsService } from './research-options.service';
import { OptionsPositioningSnapshotService } from './options-positioning-snapshot.service';
import { DhanBridgeSource } from '../autonomous/dhan-bridge.source';

/**
 * Fundamental research.
 *
 * `EntitlementsModule` is imported for `CapabilityGuard`, which gates the single
 * premium route (`/research/:symbol/analysis`) — see the controller for why the
 * statements themselves are deliberately not gated.
 *
 * `PrismaModule` backs the statement cache. No provider is registered for
 * `FINANCIAL_DATA_PROVIDER` here: `ResearchService` resolves the configured
 * vendor itself, and the token exists so tests can inject a fake without an
 * environment variable being able to do the same in production.
 *
 * `DhanBridgeSource` (stateless, no dependencies) is provided here too, so the
 * technicals route reads Indian daily bars the same way the paper agents do,
 * without importing the whole autonomous module.
 *
 * `OptionsPositioningSnapshotService` is the daily, leader-elected options
 * positioning job (off unless OPTIONS_POSITIONING_SNAPSHOT=on);
 * `ResearchOptionsService` serves what it stored.
 */
@Module({
  imports: [PrismaModule, EntitlementsModule, NseModule],
  controllers: [ResearchController],
  providers: [
    ResearchService,
    ResearchCacheService,
    ResearchAnalysisService,
    ResearchTechnicalsService,
    ResearchOptionsService,
    OptionsPositioningSnapshotService,
    DhanBridgeSource,
  ],
  exports: [ResearchService],
})
export class ResearchModule {}
