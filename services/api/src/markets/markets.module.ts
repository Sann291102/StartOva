import { Module } from '@nestjs/common';
import { DailyHistoryModule } from '../daily-history/daily-history.module';
import { WorkstationModule } from '../workstation/workstation.module';
import { MarketsController, WatchlistsController } from './markets.controller';
import { ScansService } from './scans.service';
import { WatchlistsService } from './watchlists.service';

/** Markets for every signed-in person: watchlists, sectors and scans. Nothing here needs a plan. */
@Module({
  imports: [WorkstationModule, DailyHistoryModule],
  controllers: [WatchlistsController, MarketsController],
  providers: [WatchlistsService, ScansService],
})
export class MarketsModule {}
