import { Module } from '@nestjs/common';
import { NseModule } from '../nse/nse.module';
import { SimModule } from '../sim/sim.module';
import { CompanyEventsService } from './company-events.service';
import { DailyHistoryController } from './daily-history.controller';
import { DailyHistoryService } from './daily-history.service';

/** SimModule for `MarketPriceService`: the one place an instrument row is made. */
@Module({ imports: [SimModule, NseModule], controllers: [DailyHistoryController], providers: [DailyHistoryService, CompanyEventsService], exports: [DailyHistoryService] })
export class DailyHistoryModule {}
