import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { CommonModule } from '../common/common.module';
import { BrokerModule } from '../broker/broker.module';
import { NseModule } from '../nse/nse.module';
import { NotebookModule } from '../notebook/notebook.module';
import { PaperExecutionModule } from '../paper-execution/paper-execution.module';
import { ConnectionsModule } from '../connections/connections.module';
import { MarketDataModule } from '../market-data/market-data.module';
import { RegistryModule } from '../registry/registry.module';
import { MarketSessionOrchestratorService } from './market-session-orchestrator.service';
import { CalendarWatchService } from './calendar-watch.service';
import { DhanCredentialMonitorService } from './dhan-credential-monitor.service';

@Module({
  imports: [
    PrismaModule,
    CommonModule,
    BrokerModule,
    NseModule,
    NotebookModule,
    PaperExecutionModule,
    ConnectionsModule,
    MarketDataModule,
    RegistryModule,
  ],
  providers: [MarketSessionOrchestratorService, DhanCredentialMonitorService, CalendarWatchService],
  exports: [MarketSessionOrchestratorService, DhanCredentialMonitorService],
})
export class SessionOrchestratorModule {}
