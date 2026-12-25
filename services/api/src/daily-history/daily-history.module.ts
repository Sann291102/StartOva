import { Module } from '@nestjs/common';
import { SimModule } from '../sim/sim.module';
import { DailyHistoryController } from './daily-history.controller';
import { DailyHistoryService } from './daily-history.service';

/** SimModule for `MarketPriceService`: the one place an instrument row is made. */
@Module({ imports: [SimModule], controllers: [DailyHistoryController], providers: [DailyHistoryService], exports: [DailyHistoryService] })
export class DailyHistoryModule {}
