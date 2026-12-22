import { Global, Module } from '@nestjs/common';
import { AiUsageController } from './ai-usage.controller';
import { AiUsageService } from './ai-usage.service';

/**
 * The per-user AI allowance. Global, like EntitlementsModule, so every module
 * with a customer-facing model call (Tara, Research, Sentinel) shares the one
 * service and the one count.
 */
@Global()
@Module({
  controllers: [AiUsageController],
  providers: [AiUsageService],
  exports: [AiUsageService],
})
export class AiUsageModule {}
