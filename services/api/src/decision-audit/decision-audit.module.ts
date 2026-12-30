import { Module } from '@nestjs/common';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { AdminGuard } from '../admin/admin.guard';
import { OperatorService } from '../admin/operator/operator.service';
import { DecisionAuditController } from './decision-audit.controller';
import { DecisionAuditService } from './decision-audit.service';

/** Why the paper agents decided what they decided. Reads their records, writes nothing, and is for operators only. */
@Module({
  controllers: [DecisionAuditController],
  providers: [DecisionAuditService, AdminGuard, OperatorService, AdminAccessGuard],
})
export class DecisionAuditModule {}
