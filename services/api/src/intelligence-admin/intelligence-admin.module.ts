import { Module } from '@nestjs/common';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { AdminGuard } from '../admin/admin.guard';
import { OperatorService } from '../admin/operator/operator.service';
import { WorkstationModule } from '../workstation/workstation.module';
import { AdminChartController } from './admin-chart.controller';
import { AdminChartService } from './admin-chart.service';

/**
 * Admin-only StartOva Intelligence views (M5 phase 2: the chart with prices
 * and paper trades). Kept out of the workstation folder on purpose: that
 * folder is the customer projection and may not read paper execution.
 *
 * The admin guards are re-provided here, as WorkstationModule does.
 */
@Module({
  imports: [WorkstationModule],
  controllers: [AdminChartController],
  providers: [AdminChartService, AdminGuard, OperatorService, AdminAccessGuard],
})
export class IntelligenceAdminModule {}
