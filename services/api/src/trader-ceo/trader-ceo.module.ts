import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotebookModule } from '../notebook/notebook.module';
import { ExecutionControlService } from '../paper-execution/execution-control.service';
import { NewsModule } from '../news/news.module';
import { ClaudeReviewerService } from './claude-reviewer.service';
import { LayerAClient } from './layer-a.client';
import { TraderCeoService } from './trader-ceo.service';
import { TraderCeoQueryService } from './trader-ceo-query.service';

@Module({
  imports: [PrismaModule, NotebookModule, NewsModule],
  providers: [TraderCeoService, TraderCeoQueryService, LayerAClient, ExecutionControlService, ClaudeReviewerService],
  exports: [TraderCeoService, TraderCeoQueryService],
})
export class TraderCeoModule {}
