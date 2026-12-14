import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotebookModule } from '../notebook/notebook.module';
import { ExecutionControlService } from '../paper-execution/execution-control.service';
import { LayerAClient } from './layer-a.client';
import { TraderCeoService } from './trader-ceo.service';
import { TraderCeoQueryService } from './trader-ceo-query.service';

@Module({
  imports: [PrismaModule, NotebookModule],
  providers: [TraderCeoService, TraderCeoQueryService, LayerAClient, ExecutionControlService],
  exports: [TraderCeoService, TraderCeoQueryService],
})
export class TraderCeoModule {}
