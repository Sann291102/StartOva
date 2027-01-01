import { Module } from '@nestjs/common';
import { PaperExecutionModule } from '../paper-execution/paper-execution.module';
import { SetupsController } from '../paper-execution/setups.controller';
import { AgentsAccessGuard } from '../workstation/agents-access.guard';
import { IntelligenceAccessGuard } from '../workstation/intelligence-access.guard';
import { WorkstationModule } from '../workstation/workstation.module';
import { InstitutionalController } from './institutional.controller';
import { InstitutionalModule } from './institutional.module';
import { InstitutionalViewService } from './institutional-view.service';

/** The read-only routes: the tab, and the setup behind an agent's trade. PaperExecutionModule keeps no controller of its own. */
@Module({
  imports: [WorkstationModule, InstitutionalModule, PaperExecutionModule],
  controllers: [InstitutionalController, SetupsController],
  providers: [InstitutionalViewService, IntelligenceAccessGuard, AgentsAccessGuard],
})
export class InstitutionalViewModule {}
