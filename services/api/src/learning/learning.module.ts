import { Module } from '@nestjs/common';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { AdminGuard } from '../admin/admin.guard';
import { OperatorService } from '../admin/operator/operator.service';
import { LearningController } from './learning.controller';
import { LearningApiService } from './learning.service';
import { LearningProgressService } from './learning-progress.service';
import { LearningQualityController } from './v2/learning-quality.controller';
import { LearningQualityService } from './v2/learning-quality.service';
import { LearningV2Controller } from './v2/learning-v2.controller';
import { LearningV2Service } from './v2/learning-v2.service';

/**
 * Learning Platform module (services/api side). Mirrors SentinelModule: the
 * global JwtModule (AuthGuard), the global EntitlementsModule
 * (EntitlementsService) and the global PrismaModule (PrismaService) supply the
 * cross-cutting dependencies, so nothing extra is imported here. The admin
 * guards are re-provided for the question-quality route, as WorkstationModule
 * and IntelligenceAdminModule do.
 */
@Module({
  controllers: [LearningController, LearningV2Controller, LearningQualityController],
  exports: [LearningQualityService],
  providers: [LearningApiService, LearningProgressService, LearningV2Service, LearningQualityService, AdminGuard, OperatorService, AdminAccessGuard],
})
export class LearningModule {}
