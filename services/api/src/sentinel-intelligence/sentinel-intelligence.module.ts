import { Module } from '@nestjs/common';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { AdminGuard } from '../admin/admin.guard';
import { OperatorService } from '../admin/operator/operator.service';
import { SentinelIntelligenceController } from './sentinel-intelligence.controller';
import { SentinelIntelligenceApiService } from './sentinel-intelligence.service';

/**
 * Proxy module for the SentinelIntelligence surface.
 *
 * Deliberately separate from `SentinelModule`, which owns the orchestrator's
 * `/sentinel/*` routes that `apps/web`'s existing workspace depends on. Two
 * modules, two route prefixes, no shared state — adding this one cannot change
 * the behaviour of the other.
 *
 * Mirrors `SentinelModule`'s shape exactly, including relying on the globally
 * available `PrismaService` and `EntitlementsService` rather than re-importing
 * their modules.
 */
@Module({
  controllers: [SentinelIntelligenceController],
  // The admin guards are provided here, as WorkstationModule does: the three writes are an operator's.
  providers: [SentinelIntelligenceApiService, AdminGuard, OperatorService, AdminAccessGuard],
})
export class SentinelIntelligenceModule {}
