import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DisciplineModule } from '../discipline/discipline.module';
import { PaperExecutionModule } from '../paper-execution/paper-execution.module';
import { SimModule } from '../sim/sim.module';
import { QuantBotsController, QuantBotsSwitch } from './quant-bots.controller';
import { QuantBotsService } from './quant-bots.service';
import { QuantMarketService } from './quant-market.service';
import { QuantTradesService } from './quant-trades.service';

/** Six fixed rules that trade on paper by themselves. They use the paper account everybody uses, and nothing of it knows them. */
@Module({
  imports: [AuthModule, DisciplineModule, SimModule, PaperExecutionModule],
  controllers: [QuantBotsController],
  providers: [QuantBotsSwitch, QuantMarketService, QuantTradesService, QuantBotsService],
})
export class QuantBotsModule {}
