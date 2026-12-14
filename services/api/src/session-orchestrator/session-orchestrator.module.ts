import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { CommonModule } from '../common/common.module';
import { NotebookModule } from '../notebook/notebook.module';
import { PaperExecutionModule } from '../paper-execution/paper-execution.module';
import { ConnectionsModule } from '../connections/connections.module';
import { RegistryModule } from '../registry/registry.module';
import { MarketSessionOrchestratorService } from './market-session-orchestrator.service';

@Module({
  imports: [PrismaModule, CommonModule, NotebookModule, PaperExecutionModule, ConnectionsModule, RegistryModule],
  providers: [MarketSessionOrchestratorService],
  exports: [MarketSessionOrchestratorService],
})
export class SessionOrchestratorModule {}
