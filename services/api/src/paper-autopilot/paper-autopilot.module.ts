import { Module } from '@nestjs/common';
import { PaperExecutionModule } from '../paper-execution/paper-execution.module';
import { WorkstationModule } from '../workstation/workstation.module';
import { PaperAutopilotController, PaperAutopilotOnGuard } from './paper-autopilot.controller';
import { PaperAutopilotService } from './paper-autopilot.service';

/**
 * Customer paper autopilot (M5 phase 4, owner decision O-C). Off unless
 * PAPER_AUTOPILOT=on. Reads the customer's Intelligence access from
 * WorkstationModule and uses PaperExecutionModule's account consent writer and
 * zone executor state; it places nothing itself. Entries are made only by the
 * zone executor, on the paper OMS, after its own checks.
 */
@Module({
  imports: [PaperExecutionModule, WorkstationModule],
  controllers: [PaperAutopilotController],
  providers: [PaperAutopilotService, PaperAutopilotOnGuard],
})
export class PaperAutopilotModule {}
