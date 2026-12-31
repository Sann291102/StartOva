import { Module } from '@nestjs/common';
import { IntelligenceAccessGuard } from '../workstation/intelligence-access.guard';
import { WorkstationModule } from '../workstation/workstation.module';
import { FootprintAccessService, FootprintGuard } from './footprint.access';
import { FootprintAccessController, FootprintController } from './footprint.controller';
import { FootprintCollectionService } from './footprint-collection.service';
import { FootprintRetentionService } from './footprint-retention.service';
import { FootprintService } from './footprint.service';

@Module({
  // WorkstationModule: the Intelligence access decision is made there, once for every screen.
  // CommonModule (provides LeaderElectionService) and PrismaModule are @Global().
  imports: [WorkstationModule],
  controllers: [FootprintController, FootprintAccessController],
  providers: [FootprintService, FootprintCollectionService, FootprintAccessService, FootprintGuard, FootprintRetentionService, IntelligenceAccessGuard],
  // The console reads and sets the collection; the collection knows nothing of the console.
  exports: [FootprintService, FootprintCollectionService],
})
export class FootprintModule {}
