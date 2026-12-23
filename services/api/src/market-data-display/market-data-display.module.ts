import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { AdminAccessGuard } from '../admin/admin-access.guard';
import { AdminGuard } from '../admin/admin.guard';
import { OperatorService } from '../admin/operator/operator.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AdminMarketDataController } from './admin-market-data.controller';
import { DisplayAudienceInterceptor } from './display-audience.interceptor';
import { DisplayAudienceService } from './display-audience.service';

/**
 * Market-data display (Task 9B): the daily count of signed-in customers per
 * display mode, and the operator route that reads it. The live/delayed switch
 * itself lives in the bridge; see packages/market-data/src/display.
 */
@Module({
  imports: [PrismaModule],
  controllers: [AdminMarketDataController],
  providers: [
    DisplayAudienceService,
    { provide: APP_INTERCEPTOR, useClass: DisplayAudienceInterceptor },
    AdminGuard,
    OperatorService,
    AdminAccessGuard,
  ],
  exports: [DisplayAudienceService],
})
export class MarketDataDisplayModule {}
