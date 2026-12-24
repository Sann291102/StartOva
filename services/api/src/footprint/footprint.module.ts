import { Module } from '@nestjs/common';
import { IntelligenceAccessGuard } from '../workstation/intelligence-access.guard';
import { WorkstationModule } from '../workstation/workstation.module';
import { FootprintAccessService, FootprintGuard } from './footprint.access';
import { FootprintAccessController, FootprintController } from './footprint.controller';
import { FootprintService } from './footprint.service';

@Module({
  // WorkstationModule: the Intelligence access decision is made there, once for every screen.
  imports: [WorkstationModule],
  controllers: [FootprintController, FootprintAccessController],
  providers: [FootprintService, FootprintAccessService, FootprintGuard, IntelligenceAccessGuard],
})
export class FootprintModule {}
