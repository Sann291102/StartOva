import { Module } from '@nestjs/common';
import { NseModule } from '../nse/nse.module';
import { WorkstationModule } from '../workstation/workstation.module';
import { InstitutionalMeasureService } from './institutional-measure.service';
import { InstitutionalProofService } from './institutional-proof.service';
import { InstitutionalWatchService } from './institutional-watch.service';

/** Watching, readings and the test of the rules. Nothing here can place an order: the traders are in PaperExecutionModule, which imports this. */
@Module({
  imports: [WorkstationModule, NseModule],
  providers: [InstitutionalProofService, InstitutionalWatchService, InstitutionalMeasureService],
  exports: [InstitutionalProofService, InstitutionalWatchService, InstitutionalMeasureService],
})
export class InstitutionalModule {}
