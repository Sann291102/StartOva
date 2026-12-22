import { Module } from '@nestjs/common';
import { LearningController } from './learning.controller';
import { LearningApiService } from './learning.service';
import { LearningProgressService } from './learning-progress.service';
import { LearningV2Controller } from './v2/learning-v2.controller';
import { LearningV2Service } from './v2/learning-v2.service';

/**
 * Learning Platform module (services/api side). Mirrors SentinelModule: the
 * global JwtModule (AuthGuard), the global EntitlementsModule
 * (EntitlementsService) and the global PrismaModule (PrismaService) supply the
 * cross-cutting dependencies, so nothing extra is imported here.
 */
@Module({
  controllers: [LearningController, LearningV2Controller],
  providers: [LearningApiService, LearningProgressService, LearningV2Service],
})
export class LearningModule {}
