import { Module } from '@nestjs/common';
import { ChartEventsService } from './chart-events.service';
import { EvidenceRecordService } from './evidence-record.service';
import { IntelligencePinsService } from './intelligence-pins.service';
import { MarketIntelService } from './market-intel.service';
import { StructureScanService } from './structure-scan.service';
import { WorkstationController } from './workstation.controller';
import { WorkstationService } from './workstation.service';

/** Read-only customer projection for the StartOva Intelligence screen. */
@Module({
  controllers: [WorkstationController],
  providers: [WorkstationService, MarketIntelService, StructureScanService, EvidenceRecordService, IntelligencePinsService, ChartEventsService],
})
export class WorkstationModule {}
