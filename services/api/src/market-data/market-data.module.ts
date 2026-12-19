import { Module } from '@nestjs/common';
import { CandleIngestionService } from './candle-ingestion.service';
import { MarketDataController } from './market-data.controller';
import { MarketDataService } from './market-data.service';

/**
 * Market data read + bounded session candle persistence.
 *
 * `SimulatedEngineService` is deliberately absent: the API no longer generates
 * market data at request time. `CandleIngestionService` persists real Dhan
 * bars sequentially from the coordinated `:4600` bridge into Postgres `Candle`.
 */
@Module({
  controllers: [MarketDataController],
  providers: [MarketDataService, CandleIngestionService],
  exports: [MarketDataService, CandleIngestionService],
})
export class MarketDataModule {}
