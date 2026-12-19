import { Module } from '@nestjs/common';
import { MarketIntelService } from './market-intel.service';
import { WorkstationController } from './workstation.controller';
import { WorkstationService } from './workstation.service';

/** Read-only customer projection for the StartOva Intelligence screen. */
@Module({
  controllers: [WorkstationController],
  providers: [WorkstationService, MarketIntelService],
})
export class WorkstationModule {}
