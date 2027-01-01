import { Module } from '@nestjs/common';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { AdminGuard } from '../admin/admin.guard';
import { OperatorService } from '../admin/operator/operator.service';
import { AdminIntelligenceAccessController } from './admin-intelligence-access.controller';
import { AdminIntelligenceOpsController } from './admin-intelligence-ops.controller';
import { RegistryModule } from '../registry/registry.module';
import { ChartEventsService } from './chart-events.service';
import { EvidenceRecordService } from './evidence-record.service';
import { AgentsAccessGuard } from './agents-access.guard';
import { IntelligenceAccessGuard } from './intelligence-access.guard';
import { IntelligenceAccessService } from './intelligence-access.service';
import { IntelligenceOpsService } from './intelligence-ops.service';
import { IntelligencePinsService } from './intelligence-pins.service';
import { LiveEventsService } from './live-events.service';
import { MarketIntelService } from './market-intel.service';
import { MotionService } from './motion.service';
import { SectorMapService } from './sector-map.service';
import { StageService } from './stage.service';
import { StructureScanService } from './structure-scan.service';
import { WorkstationAccessController, WorkstationController } from './workstation.controller';
import { WorkstationService } from './workstation.service';

/**
 * Read-only customer projection for the StartOva Intelligence screen, plus
 * its access decision (M5 phase 3), the admin grant / revoke for it, and the
 * admin operations view (PR E).
 *
 * The admin guards are re-provided here, as GraphModule and KnowledgeModule
 * do: AdminModule exports nothing, and the admin routes stay behind the same
 * composed double factor (operator token + admin identity).
 */
@Module({
  // RegistryModule: an agent's word is decided there, for this screen and the console.
  imports: [RegistryModule],
  controllers: [WorkstationController, WorkstationAccessController, AdminIntelligenceAccessController, AdminIntelligenceOpsController],
  providers: [
    WorkstationService,
    MarketIntelService,
    StructureScanService,
    SectorMapService,
    StageService,
    MotionService,
    EvidenceRecordService,
    IntelligencePinsService,
    ChartEventsService,
    LiveEventsService,
    IntelligenceAccessService,
    IntelligenceAccessGuard,
    AgentsAccessGuard,
    IntelligenceOpsService,
    AdminGuard,
    OperatorService,
    AdminAccessGuard,
  ],
  // The admin chart view (IntelligenceAdminModule) reads candles through the
  // scan's own bridge call, so the bridge URL is still built in one place.
  // IntelligenceAccessService: the customer paper autopilot (M5 phase 4) needs
  // the same access decision, in its own routes and in the zone executor.
  // WorkstationService & MarketIntelService: reused by Tara AI read-only tools.
  // SectorMapService: GET /markets/sectors, for everyone.
  exports: [StructureScanService, IntelligenceAccessService, WorkstationService, MarketIntelService, SectorMapService],
})
export class WorkstationModule {}
